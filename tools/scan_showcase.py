"""Rank every one-second-aligned 15 s and 30 s window in the two prepared clips.

Run with NumPy installed:
    python3 tools/scan_showcase.py DESKTOP_PROJECT DYNAMIC_EVENTS_DIR OUTPUT_CSV

Clip bounds are half-open and relative to the original 180-second clip.
The eligibility flag covers play and tracking. The strict flag also requires
25/29 retained joints in both groups, at most 2% incomplete bilateral lower
chains in each, and zero full-pose dropouts among the carrier and neighbors.
"""

import argparse
import csv
import json
import math
import warnings
from pathlib import Path
import numpy as np

from showcase_source import JOINTS, retained_joints, source_frames

FPS = 25
LOWER = [
    i
    for i, name in enumerate(JOINTS)
    if name[1:] in ("Knee", "Ankle", "BigToe", "SmallToe", "Heel")
]
FEET = [i for i in LOWER if JOINTS[i][1:] != "Knee"]
JINDEX = {name: i for i, name in enumerate(JOINTS)}
RESTART = ("throw_in_", "free_kick_", "goal_kick_", "corner_", "kick_off", "penalty_")


def longest(a):
    edge = np.diff(np.r_[False, a, False].astype(int))
    on, off = np.flatnonzero(edge == 1), np.flatnonzero(edge == -1)
    return max(off - on, default=0)


def extract(project, entry):
    p = project / "data" / entry["path"]
    src = json.loads(p.read_bytes())
    roster = src["players"]
    ids = np.array([int(x["id"]) for x in roster])
    player_index = {pid: i for i, pid in enumerate(ids)}
    n = len(src["frames"])
    player_count = len(ids)
    start = src["frames"][0]["frame"]
    match = p.stem.split("_")[0]
    seen = np.zeros((n, player_count), dtype=int)
    xy = np.full((n, player_count, 2), np.nan)
    ball = np.full((n, 3), np.nan)
    mask = np.zeros((n, player_count, 29), bool)
    feet = np.full((n, player_count, len(FEET), 2), np.nan)
    foot_idx = {j: i for i, j in enumerate(FEET)}
    frame_seen = np.zeros(n, int)
    for row in source_frames(project, match, start, n):
        i = row["frame"] - start
        frame_seen[i] += 1
        ball[i] = [row["ball_data"].get(key) for key in "xyz"]
        for player in row["player_data"]:
            pid = player["player_id"]
            if pid not in player_index:
                continue
            col = player_index[pid]
            seen[i, col] += 1
            xy[i, col] = [player["x"], player["y"]]
            for name, xyz in retained_joints(player):
                j = JINDEX[name]
                mask[i, col, j] = True
                if j in foot_idx:
                    feet[i, col, foot_idx[j]] = xyz[:2]
    return dict(
        ids=ids,
        frame_seen=frame_seen,
        seen=seen,
        xy=xy,
        ball=ball,
        mask=mask,
        feet=feet,
        start=start,
    )


def event_data(file, start, n, ids, period):
    # Convert official 10 Hz match positions to the local 25 Hz replay frame.
    local = lambda t: math.floor(float(t) * FPS / 10 + 0.5) - start
    lookup = {pid: i for i, pid in enumerate(ids)}
    owners = np.full(n, -1, int)
    carries = np.zeros(n, bool)
    completed = []
    shots = []
    changes = []
    dead = np.zeros(n, bool)
    last = None
    with file.open(encoding="utf-8-sig") as stream:
        rows = list(csv.DictReader(stream))
    for r in sorted(
        (
            r
            for r in rows
            if int(r["period"]) == period
            and r["event_type"] == "player_possession"
            and r["frame_start"]
            and r["frame_end"]
        ),
        key=lambda r: int(r["frame_start"]),
    ):
        lo, hi = local(r["frame_start"]), local(r["frame_end"])
        if r["start_type"].startswith(RESTART) and last is not None:
            # Do not count a pause between an earlier spell and this restart as active play.
            dead[max(0, min(n, last[1] + 1)) : max(0, min(n, lo + 1))] = True
        if last and last[0] != r["team_id"] and 0 <= lo < n:
            changes.append(lo)
        last = (r["team_id"], hi)
        if hi < 0 or lo >= n or not r["player_id"] or int(r["player_id"]) not in lookup:
            continue
        if r.get("is_header") == "True" or r.get("hand_pass") == "True":
            continue
        sl = slice(max(lo, 0), min(n, hi + 1))
        owners[sl] = lookup[int(r["player_id"])]
        if r["carry"] == "True":
            carries[sl] = True
        if (
            r["end_type"] == "pass"
            and r["pass_outcome"] == "successful"
            and 0 <= hi < n
        ):
            completed.append(hi)
        if r["end_type"] in ("shot", "goal") and 0 <= hi < n:
            shots.append(hi)
    return owners, carries, completed, shots, changes, dead


def score_clip(a, events, match, period):
    ids = a["ids"]
    ball = a["ball"]
    xy = a["xy"]
    mask = a["mask"]
    n, player_count = mask.shape[:2]
    joint_count = mask.sum(axis=2)
    complete = mask[:, :, LOWER].all(axis=2)
    owners, carries, passed, shots, changes, dead = event_data(
        events, int(a["start"]), n, ids, period
    )
    frames = np.arange(n)
    possession = owners >= 0
    owner_index = np.maximum(0, owners)
    # The carrier during a possession interval, and the nearest two other players
    # within 6 m of the carrier (or the ball while it travels).
    anchor = np.where(possession[:, None], xy[frames, owner_index], ball[:, :2])
    d = np.linalg.norm(xy - anchor[:, None], axis=2)
    d[frames[possession], owner_index[possession]] = np.inf
    near_indices = np.argsort(d, axis=1)[:, :2]
    nearby = np.zeros_like(d, dtype=bool)
    nearby[frames[:, None], near_indices] = d[frames[:, None], near_indices] <= 6.0
    usable = np.ones((n, player_count), dtype=bool)
    for side in "lr":
        usable &= mask[:, :, JINDEX[side + "Knee"]] & mask[:, :, JINDEX[side + "Ankle"]]
        usable &= mask[
            :, :, [JINDEX[side + n] for n in ("Heel", "BigToe", "SmallToe")]
        ].any(axis=2)
    near_functional_missing = ((~usable) & nearby).sum(axis=1)
    carrier_functional_missing = ~usable[frames, owner_index]
    nearby_counts = nearby.sum(axis=1)
    nearby_joints = (joint_count * nearby).sum(axis=1)
    nearby_incomplete = ((~complete) & nearby).sum(axis=1)
    nearby_pose_gaps = ((joint_count == 0) & nearby).sum(axis=1)
    carrier_joints = joint_count[frames, owner_index]
    carrier_leg_missing = ~complete[frames, owner_index]
    carrier_pose_missing = (carrier_joints == 0) & possession
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        foot_gap = np.nanmin(
            np.linalg.norm(a["feet"][frames, owner_index] - ball[:, None, :2], axis=2),
            axis=1,
        )
    speed = np.r_[0, np.linalg.norm(np.diff(ball[:, :2], axis=0), axis=1) * FPS]
    vz = np.r_[0, np.diff(ball[:, 2]) * FPS]
    ground = (ball[:, 2] < 0.45) & (abs(vz) < 1.4) & ~dead
    ground_centers = np.zeros(n, bool)
    ground_centers[1:-1] = ground[:-2] & ground[1:-1] & ground[2:]
    residual_cm = np.zeros(n)
    residual_cm[1:-1] = 100 * (ball[1:-1, 2] - (ball[:-2, 2] + ball[2:, 2]) * 0.5)
    outside = (np.abs(ball[:, 0]) > 53) | (np.abs(ball[:, 1]) > 34.5)
    footplay = possession & (ball[:, 2] < 0.45) & (abs(vz) < 1.4)
    motion = np.linalg.norm(np.diff(xy, axis=0), axis=2) * FPS
    invalid = (
        (a["frame_seen"] != 1)
        | (a["seen"] != 1).any(axis=1)
        | (~np.isfinite(xy)).any(axis=(1, 2))
        | (~np.isfinite(ball)).any(axis=1)
    )
    teleport = np.r_[False, (motion > 13).any(axis=1)]
    # Reciprocal assignment reversal between nearby players; require both IDs
    # to jump >= 0.30 m and the swap to save >= 0.45 m combined travel.
    swap = np.zeros(n, bool)
    for i in range(1, n):
        cross = np.linalg.norm(xy[i, :, None, :] - xy[i - 1, None, :, :], axis=2)
        same = cross.diagonal()
        save = same[:, None] + same[None, :] - cross - cross.T
        suspect = (save > 0.45) & (np.minimum(same[:, None], same[None, :]) >= 0.30)
        swap[i] = suspect.any()
    event_count = lambda events, lo, hi: sum(lo <= e < hi for e in events)
    out = []
    for seconds in (15, 30):
        for lo in range(0, n - seconds * FPS + 1, FPS):
            hi = lo + seconds * FPS
            sl = slice(lo, hi)
            has_carrier = possession[sl]
            carrier_observations = carrier_joints[sl][has_carrier]
            near_total = sum(nearby_counts[sl])
            carrier_mean = (
                np.mean(carrier_observations) if len(carrier_observations) else 0
            )
            near_mean = sum(nearby_joints[sl]) / max(1, near_total)
            carrier_missing_rate = (
                np.mean(carrier_leg_missing[sl][has_carrier])
                if has_carrier.any()
                else 1
            )
            near_missing_rate = sum(nearby_incomplete[sl]) / max(1, near_total)
            window_foot_gaps = foot_gap[sl][footplay[sl]]
            valid = window_foot_gaps[np.isfinite(window_foot_gaps)]
            foot_med = np.median(valid) if len(valid) else 3.0
            center = slice(lo + 1, hi - 1)
            local_z = residual_cm[center][ground_centers[center]]
            jitter_cm = np.sqrt(np.mean(local_z**2)) if len(local_z) else 4.0
            pass_count = event_count(passed, lo, hi)
            shot_count = event_count(shots, lo, hi)
            turnovers = event_count(changes, lo, hi)
            carry = carries[sl].mean()
            moving = (speed[sl] >= 1).mean()
            missing = int(invalid[sl].sum())
            jumps = int(teleport[lo + 1 : hi].sum())
            swaps = int(swap[lo + 1 : hi].sum())
            dead_n = int(dead[sl].sum())
            stationary = int(longest(speed[sl] < 0.65))
            gaps = int(carrier_pose_missing[sl].sum() + nearby_pose_gaps[sl].sum())
            carry_gaps = int(carrier_pose_missing[sl].sum())
            # Main score: observed pose 65; contact 15; action 15; continuity 5.
            pose = (
                0.40 * carrier_mean / 29
                + 0.26 * near_mean / 29
                + 0.21 * (1 - carrier_missing_rate)
                + 0.13 * (1 - near_missing_rate)
            )
            foot_valid = len(valid) / max(1, len(window_foot_gaps))
            align = (
                0.60 * max(0.0, 1 - foot_med / 1.8)
                + 0.25 * max(0.0, 1 - jitter_cm / 2.0)
                + 0.15 * foot_valid
            )
            action = (
                0.45 * min(1.0, (pass_count + 2 * shot_count) / (seconds / 6))
                + 0.35 * moving
                + 0.20 * min(1.0, carry / 0.4)
            )
            continuous = not (missing or jumps or swaps)
            active = (
                not dead_n
                and longest(outside[sl]) < 13
                and stationary <= 50
                and moving >= 0.65
                and (
                    pass_count
                    or shot_count
                    or turnovers
                    or longest(carries[sl]) >= 3 * FPS
                )
                and has_carrier.mean() >= 0.30
            )
            carrier_functional_rate = (
                np.mean(carrier_functional_missing[sl][has_carrier])
                if has_carrier.any()
                else 1
            )
            near_functional_rate = sum(near_functional_missing[sl]) / max(1, near_total)
            strict = bool(
                active
                and continuous
                and carrier_mean >= 25
                and near_mean >= 25
                and max(carrier_missing_rate, near_missing_rate) <= 0.02
                and gaps == 0
            )
            score = 65 * pose + 15 * align + 15 * action + 5 * int(continuous)
            out.append(
                dict(
                    match=match,
                    seconds=seconds,
                    start_s=lo // FPS,
                    end_s=hi // FPS,
                    lo=lo,
                    hi=hi,
                    score=round(score, 5),
                    eligible=bool(active and continuous),
                    strict=strict,
                    carrier_mean=round(carrier_mean, 4),
                    near_mean=round(near_mean, 4),
                    carrier_lower_missing=round(carrier_missing_rate, 5),
                    near_lower_missing=round(near_missing_rate, 5),
                    carrier_frames=int(has_carrier.sum()),
                    near_observations=int(near_total),
                    carrier_gaps=carry_gaps,
                    near_gaps=int(sum(nearby_pose_gaps[sl])),
                    foot_gap_m=round(foot_med, 4),
                    foot_valid=round(foot_valid, 4),
                    z_rms_jitter_cm=round(jitter_cm, 4),
                    ground_center_samples=len(local_z),
                    carrier_functional_missing=round(carrier_functional_rate, 5),
                    near_functional_missing=round(near_functional_rate, 5),
                    near_any_lower_missing_frame=round(
                        np.sum(nearby_incomplete[sl] > 0)
                        / max(1, np.sum(nearby_counts[sl] > 0)),
                        5,
                    ),
                    near_any_functional_missing_frame=round(
                        np.sum(near_functional_missing[sl] > 0)
                        / max(1, np.sum(nearby_counts[sl] > 0)),
                        5,
                    ),
                    whole_roster_pose_dropouts=int((joint_count[sl] == 0).sum()),
                    passes=pass_count,
                    shots=shot_count,
                    transitions=turnovers,
                    carry_s=round(float(carries[sl].sum()) / FPS, 2),
                    moving=round(float(moving), 3),
                    dead_frames=dead_n,
                    still_run=stationary,
                    missing=missing,
                    teleports=jumps,
                    swap_flags=swaps,
                )
            )
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("events", type=Path)
    parser.add_argument("output_csv", type=Path)
    args = parser.parse_args()
    catalog = json.loads((args.project / "data/catalog.json").read_bytes())
    ranking = []
    for entry in catalog["clips"]:
        match_id = Path(entry["path"]).stem.split("_")[0]
        observations = extract(args.project, entry)
        match = json.loads(
            (args.project / "data" / f"{match_id}_match.json").read_bytes()
        )
        tracking_frame = observations["start"] * 10 / FPS
        period = next(
            p["period"]
            for p in match["match_periods"]
            if p["start_frame"] <= tracking_frame <= p["end_frame"]
        )
        ranking.extend(
            score_clip(
                observations,
                args.events / f"{match_id}_dynamic_events.csv",
                match_id,
                period,
            )
        )
    ranking.sort(key=lambda row: (row["eligible"], row["score"]), reverse=True)
    args.output_csv.parent.mkdir(parents=True, exist_ok=True)
    with args.output_csv.open("w", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=ranking[0], lineterminator="\n")
        writer.writeheader()
        writer.writerows(ranking)
    print(
        f'{len(ranking)} windows scored; {sum(r["strict"] for r in ranking)} pass all gates.'
    )


if __name__ == "__main__":
    main()
