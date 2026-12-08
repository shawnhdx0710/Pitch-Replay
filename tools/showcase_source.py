"""Read the original SkillCorner pose observations without filling any missing joints."""

import json
import math
import re
import zipfile

JOINTS = (
    "lShoulder rShoulder lEye rEye nose midHip lHip rHip lKnee rKnee "
    "lAnkle rAnkle lElbow rElbow lWrist rWrist lBigToe rBigToe lHeel rHeel "
    "lSmallToe rSmallToe lEar rEar neck lThumb rThumb lPinky rPinky"
).split()
LIMIT_15 = {"lShoulder", "rShoulder", "lEye", "rEye", "nose", "lEar", "rEar"}
FRAME_FIELD = re.compile(rb'"frame"\s*:\s*(\d+)')


def retained_joints(player):
    for name, joint in (player.get("joints") or {}).items():
        if name not in JOINTS or not joint:
            continue
        error = joint.get("p90_mae_cm")
        xyz = joint.get("xyz")
        if (
            error is not None
            and 0 <= error <= (15 if name in LIMIT_15 else 20)
            and xyz
            and len(xyz) == 3
            and all(isinstance(v, (int, float)) and math.isfinite(v) for v in xyz)
        ):
            yield name, xyz


def source_frames(project, match_id, start, count):
    path = project / "data/raw" / f"{match_id}.jsonl.zip"
    with zipfile.ZipFile(path) as archive, archive.open(f"{match_id}.jsonl") as source:
        for line in source:
            # Skip to the requested time without parsing all earlier skeletons.
            match = FRAME_FIELD.search(line, 0, 180)
            if not match and not line.strip():
                continue
            frame = int(match[1]) if match else json.loads(line)["frame"]
            if frame < start:
                continue
            if frame >= start + count:
                break
            yield json.loads(line)


def source_coverage(project, match_id, start, count):
    coverage = []
    for row in source_frames(project, match_id, start, count):
        if row["frame"] != start + len(coverage):
            raise ValueError(f"{match_id}: incomplete tracking in showcase window")
        coverage.append(
            {
                p["player_id"]: sum(1 for _ in retained_joints(p))
                for p in row["player_data"]
            }
        )
    if len(coverage) != count:
        raise ValueError(f"{match_id}: source ends before showcase window")
    return coverage
