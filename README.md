# Pitch Replay Studio

An interactive football replay website for two three-minute A-League clips. Visitors need a web browser. The app uses native HTML, JavaScript, and Canvas.

Serve the static site from this directory with `python3 -m http.server 8000 --directory dist`. Open `http://localhost:8000`. The prepared data is included. The browser downloads one clip's tracking on selection and ten-second pose segments on demand in Player Shoulder.

## Replay controls

Click a player on the pitch or use the inspector to follow them. Space toggles playback, the arrow keys step one recorded frame, and 1 and 2 switch views. The same timeline drives both views. Match events, the speed menu, the five-second loop, and links to individual moments support repeat review.

## Regenerate data

The optional exporter uses the original Pitch Replay project's `player_pose.py`, prepared clip files, and match metadata. Supply that project directory and a folder containing `1996435_dynamic_events.csv` and `1925299_dynamic_events.csv` from SkillCorner's open-data repository.

```sh
python3 tools/export_web.py /path/to/desktop-project /path/to/match-event-csvs
```

Data comes from [SkillCorner Open Data](https://github.com/SkillCorner/opendata) and [Body Pose](https://huggingface.co/datasets/SkillCorner/opendata-bodypose). The data license is in `dist/data/LICENSE.txt`. Barlow Semi Condensed uses the license in `dist/fonts/OFL.txt`.
