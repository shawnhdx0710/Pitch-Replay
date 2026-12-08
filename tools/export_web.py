"""Export the curated showcase with clip-local pose chunks, events and possessions.

Call with the term project directory and the directory containing SkillCorner's
two <match_id>_dynamic_events.csv files. The desktop pose module reconstructs
joints once here so visitors only download the time window they're reviewing.
"""

import argparse
import csv
import importlib.util
import json
import math
import struct
from tempfile import TemporaryDirectory
from pathlib import Path

from showcase_source import source_coverage

FPS = 25
CHUNK_FRAMES = 250
OUTPUT = Path(__file__).resolve().parents[1] / "dist" / "data"
POINT = struct.Struct("<hhh")
PLAYER = struct.Struct("<hhhhI")
MISSING = -32768

# Window bounds and landing frames are relative to each original three-minute clip.
# Match ID, start (seconds), duration (seconds), landing (local frame), followed player.
SHOWCASE = [
    (
        "1925299",
        121,
        15,
        42,
        51002,
    ),  # O’Shea controls the ball before a completed pass.
    ("1925299", 52, 15, 120, 965697),  # Herrington receives and distributes.
]


def clip_events(path, start, length, period):
    def local_frame(csv_frame):
        # Dynamic Events uses 10 Hz. Align its intervals and its event markers
        # to the same nearest 25 Hz replay frame.
        return math.floor(float(csv_frame) * FPS / 10 + .5) - start

    events = []
    possessions = []
    with path.open(encoding='utf-8-sig', newline='') as source:
        for row in csv.DictReader(source):
            if int(row['period']) != period:
                continue
            kind = row['event_type']
            if kind == 'player_possession':
                # Keep foot possessions for the render layer, including one-touch
                # events that start and end on the same frame.
                if (row['player_id'] and row['frame_start'] and row['frame_end']
                        and row['is_header'] != 'True' and row['hand_pass'] != 'True'):
                    first = max(0, local_frame(row['frame_start']))
                    last = min(length - 1, local_frame(row['frame_end']))
                    if first <= last:
                        possessions.append(dict(start=first, end=last, playerId=int(row['player_id'])))
                ending = row['end_type']
                if ending not in ('pass', 'shot', 'goal'):
                    continue
                kind = ending
                label = ('Completed pass' if row['pass_outcome'] == 'successful' else 'Pass') if kind == 'pass' else kind.title()
                time = row['frame_end']
            elif kind in ('off_ball_run', 'on_ball_engagement'):
                label = (row['event_subtype'] or kind).replace('_', ' ').capitalize()
                time = row['frame_start']
            else:
                continue
            if not time:
                continue
            frame = local_frame(time)
            if 0 <= frame < length:
                events.append(dict(frame=frame, type=kind, label=label,
                                   playerId=int(row['player_id']) if row['player_id'] else None,
                                   teamId=int(row['team_id']) if row['team_id'] else None))
    return sorted(events, key=lambda e: e['frame']), sorted(possessions, key=lambda p: p['start'])


def encode_clip(project, entry, window, events_dir, pose_module, output):
    payload_path = project / "data" / entry["path"]
    match_id = payload_path.stem.split("_")[0]
    offset, duration, landing, featured = window
    clip_id = f"{match_id}-{offset}-{duration}"
    out = output / clip_id
    out.mkdir(parents=True, exist_ok=True)
    match = json.loads((project / "data" / f"{match_id}_match.json").read_bytes())
    payload = json.loads(payload_path.read_bytes())
    raw_pose = payload_path.with_suffix(".pose").read_bytes()
    poses = pose_module.PoseTrack(payload, raw_pose, FPS)
    frames = payload["frames"]
    first = offset * FPS
    count = duration * FPS
    end = first + count
    if first < 0 or end > len(frames) or not 0 <= landing < count:
        raise ValueError(f"{clip_id}: showcase or landing frame outside source")
    start = frames[first]["frame"]
    coverage = source_coverage(project, match_id, start, count)
    names = payload["jointNames"] + ["headCenter"]
    roster = payload["players"]
    info = {p["id"]: p for p in match["players"]}
    for p in roster:
        p["role"] = info[p["id"]]["player_role"]["name"]
    player_ids = [p["id"] for p in roster]
    headings = {}
    for pid in player_ids:
        measured = [motion[0] if motion else None for motion in poses.motion[pid]]
        headings[pid] = pose_module.smoothCamera(measured)
    tracking = bytearray()
    chunk = bytearray()
    for local, frame in enumerate(frames[first:end]):
        index = first + local
        players = {p["player_id"]: p for p in frame["player_data"]}
        ball = frame["ball_data"]
        tracking.extend(POINT.pack(*(round(ball[axis] * 100) for axis in "xyz")))
        for pid in player_ids:
            player = players[pid]
            skeleton = poses.skeleton(index, player)
            x, y = player["x"], player["y"]
            dx, dy = headings[pid][index] or poses.motion[pid][index][0]
            # One bit per replay landmark identifies direct source support.
            # A short-gap interpolation can exist in observedPose even when the
            # source joint is absent, so check the original pose record as well.
            pose_entry = poses.playerFrames[pid][index]
            observed = poses.observedPose(pid, index)
            source_mask = sum(1 << j for j, name in enumerate(payload["jointNames"])
                              if name in observed and poses.readJoint(pose_entry, j) is not None)
            tracking.extend(
                PLAYER.pack(
                    round(x * 100),
                    round(y * 100),
                    round(math.atan2(dy, dx) * 10000),
                    coverage[local][pid],
                    source_mask,
                )
            )
            for name in names:
                point = skeleton.get(name)
                if point is None:
                    chunk.extend(POINT.pack(MISSING, MISSING, MISSING))
                else:
                    px, py, pz = point
                    chunk.extend(
                        POINT.pack(
                            round((px - x) * 100),
                            round((py - y) * 100),
                            round(pz * 100),
                        )
                    )
        if (local + 1) % CHUNK_FRAMES == 0 or local == count - 1:
            (out / f"{local//CHUNK_FRAMES}.bin").write_bytes(chunk)
            chunk.clear()
    (out / "tracking-pose.bin").write_bytes(tracking)
    period = next(
        x["period"]
        for x in match["match_periods"]
        if x["start_frame"] <= start * 10 / FPS <= x["end_frame"]
    )
    hh, mm, ss = map(float, frames[first]["timestamp"].split(":"))
    base = f"data/{clip_id}/"
    home, away = match["home_team"], match["away_team"]
    events, possessions = clip_events(
        events_dir / f"{match_id}_dynamic_events.csv", start, count, period
    )
    print(f"{clip_id}: {count} frames, {len(events)} events", flush=True)
    return dict(
        id=clip_id,
        matchId=match_id,
        home="Brisbane Roar" if match_id == "1925299" else home["short_name"],
        away=away["short_name"],
        homeId=home["id"],
        awayId=away["id"],
        homeCode=home["acronym"],
        awayCode=away["acronym"],
        date=match["date_time"][:10],
        venue=match["stadium"]["name"],
        competition="A-League Men · " + match["competition_round"]["name"],
        period=period,
        startFrame=start,
        startSeconds=hh * 3600 + mm * 60 + ss,
        count=count,
        featuredId=featured,
        landingFrame=landing,
        coverageTotal=29,
        hasJointMask=True,
        players=roster,
        events=events,
        possessions=possessions,
        tracking=base + "tracking-pose.bin",
        posePattern=base + "{chunk}.bin",
        chunkFrames=CHUNK_FRAMES,
        jointNames=names,
    )


def data_files(clips):
    files = set()
    for clip in clips:
        files.add(Path(clip["tracking"]).relative_to("data"))
        for chunk in range(math.ceil(clip["count"] / clip["chunkFrames"])):
            name = clip["posePattern"].replace("{chunk}", str(chunk))
            files.add(Path(name).relative_to("data"))
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("events_dir", type=Path)
    args = parser.parse_args()
    spec = importlib.util.spec_from_file_location(
        "desktop_pose", args.project / "player_pose.py"
    )
    pose_module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(pose_module)
    catalog = json.loads((args.project / "data/catalog.json").read_bytes())
    entries = {
        Path(entry["path"]).stem.split("_")[0]: entry for entry in catalog["clips"]
    }
    target = OUTPUT / "catalog.json"
    previous = json.loads(target.read_bytes())["clips"] if target.exists() else []
    OUTPUT.mkdir(parents=True, exist_ok=True)
    # Publish the catalog after every referenced file is ready. Only remove
    # files retired by the previous catalog; the data license lives here too.
    with TemporaryDirectory(dir=OUTPUT.parent) as temp:
        staging = Path(temp)
        clips = [
            encode_clip(
                args.project,
                entries[match_id],
                window,
                args.events_dir,
                pose_module,
                staging,
            )
            for match_id, *window in SHOWCASE
        ]
        files = data_files(clips)
        for path in files:
            (OUTPUT / path).parent.mkdir(parents=True, exist_ok=True)
            (staging / path).replace(OUTPUT / path)
        result = dict(fps=FPS, pitch=catalog["pitch"], clips=clips)
        new_catalog = staging / "catalog.json"
        new_catalog.write_text(
            json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n"
        )
        new_catalog.replace(target)
    retired = data_files(previous) - files
    for path in retired:
        (OUTPUT / path).unlink(missing_ok=True)
    for directory in {path.parent for path in retired}:
        folder = OUTPUT / directory
        if folder.is_dir() and not any(folder.iterdir()):
            folder.rmdir()


if __name__ == "__main__":
    main()
