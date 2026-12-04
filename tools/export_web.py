"""Bake the term project's two prepared clips for static browser playback.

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
from pathlib import Path

FPS = 25
CHUNK_FRAMES = 250
OUTPUT = Path(__file__).resolve().parents[1] / 'dist' / 'data'
POINT = struct.Struct('<hhh')
PLAYER = struct.Struct('<hhhh')
MISSING = -32768


def clip_events(path, start, length, period):
    events = []
    with path.open(encoding='utf-8-sig', newline='') as source:
        for row in csv.DictReader(source):
            if int(row['period']) != period:
                continue
            kind = row['event_type']
            if kind == 'player_possession':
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
            frame = math.floor(float(time) * FPS / 10 + .5) - start
            if 0 <= frame < length:
                events.append(dict(frame=frame, type=kind, label=label,
                                   playerId=int(row['player_id']) if row['player_id'] else None,
                                   teamId=int(row['team_id']) if row['team_id'] else None))
    return sorted(events, key=lambda e: e['frame'])


def encode_clip(project, entry, events_dir, pose_module):
    payload_path = project / 'data' / entry['path']
    match_id = payload_path.stem.split('_')[0]
    out = OUTPUT / match_id
    out.mkdir(parents=True, exist_ok=True)
    match = json.loads((project/'data'/f'{match_id}_match.json').read_bytes())
    payload = json.loads(payload_path.read_bytes())
    raw_pose = payload_path.with_suffix('.pose').read_bytes()
    poses = pose_module.PoseTrack(payload, raw_pose, FPS)
    frames = payload['frames']
    start = frames[0]['frame']
    names = payload['jointNames'] + ['headCenter']
    roster = payload['players']
    info = {p['id']:p for p in match['players']}
    for p in roster:
        p['role'] = info[p['id']]['player_role']['name']
    player_ids = [p['id'] for p in roster]
    headings = {}
    for pid in player_ids:
        measured = [motion[0] if motion else None for motion in poses.motion[pid]]
        headings[pid] = pose_module.smoothCamera(measured)
    tracking = bytearray()
    chunk = bytearray()
    for index, frame in enumerate(frames):
        players = {p['player_id']: p for p in frame['player_data']}
        ball = frame['ball_data']
        tracking.extend(POINT.pack(*(round(ball[axis]*100) for axis in 'xyz')))
        for pid in player_ids:
            player = players[pid]
            skeleton = poses.skeleton(index,player)
            x,y = player['x'],player['y']
            _, offset = poses.playerFrames[pid][index]
            count = sum(raw_pose[offset+i*6:offset+i*6+2] != b'\x00\x80' for i in range(len(payload['jointNames'])))
            dx,dy = headings[pid][index] or poses.motion[pid][index][0]
            tracking.extend(PLAYER.pack(round(x*100),round(y*100),round(math.atan2(dy,dx)*10000),count))
            for name in names:
                point = skeleton.get(name)
                if point is None:
                    chunk.extend(POINT.pack(MISSING,MISSING,MISSING))
                else:
                    px,py,pz = point
                    chunk.extend(POINT.pack(round((px-x)*100),round((py-y)*100),round(pz*100)))
        if (index+1)%CHUNK_FRAMES == 0 or index == len(frames)-1:
            (out/f'{index//CHUNK_FRAMES}.bin').write_bytes(chunk)
            chunk.clear()
    (out/'tracking.bin').write_bytes(tracking)
    period = next(x['period'] for x in match['match_periods'] if x['start_frame'] <= start*10/FPS <= x['end_frame'])
    hh,mm,ss = map(float,frames[0]['timestamp'].split(':'))
    base = f'data/{match_id}/'
    home, away = match['home_team'], match['away_team']
    events = clip_events(events_dir/f'{match_id}_dynamic_events.csv',start,len(frames),period)
    print(f'{match_id}: {len(frames)} frames, {len(events)} events',flush=True)
    return dict(id=match_id, home='Brisbane Roar' if match_id=='1925299' else home['short_name'],
                away=away['short_name'],homeId=home['id'],awayId=away['id'],homeCode=home['acronym'],
                awayCode=away['acronym'],date=match['date_time'][:10],venue=match['stadium']['name'],
                competition='A-League Men · '+match['competition_round']['name'],period=period,
                startFrame=start,startSeconds=hh*3600+mm*60+ss,count=len(frames),featuredId=payload['featuredPlayerId'],
                players=roster,events=events,tracking=base+'tracking.bin',posePattern=base+'{chunk}.bin',
                chunkFrames=CHUNK_FRAMES,jointNames=names)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('project',type=Path)
    parser.add_argument('events_dir',type=Path)
    args=parser.parse_args()
    spec=importlib.util.spec_from_file_location('desktop_pose',args.project/'player_pose.py')
    pose_module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(pose_module)
    catalog=json.loads((args.project/'data/catalog.json').read_bytes())
    clips=[encode_clip(args.project,entry,args.events_dir,pose_module) for entry in catalog['clips']]
    (OUTPUT/'catalog.json').write_text(json.dumps(dict(fps=FPS,pitch=catalog['pitch'],clips=clips),ensure_ascii=False,separators=(',',':'))+'\n')


if __name__=='__main__':
    main()
