# Pitch Replay Studio

Two 15-second passages of open play from Brisbane Roar vs Perth Glory. The replay opens on Jay O’Shea’s touch at 1.68 seconds in the clip. The clip library also includes Lucas Herrington’s passing sequence. Visitors need a web browser. The app uses native HTML, JavaScript, and Canvas.

Serve the static site from this directory with `python3 -m http.server 8000 --directory dist`. Open `http://localhost:8000`. The prepared data is included. The landing frame and featured player come from the selected clip. Player Shoulder loads only the pose segments it needs.

## Replay controls

Click a player on the pitch or use the inspector to follow them. Space toggles playback, the arrow keys step one recorded frame, and 1 and 2 switch views. The same timeline drives both views. Match events, the speed menu, the five-second loop, and links to individual moments support repeat review.

## Regenerate data

The optional exporter reads the desktop project's prepared clips, match metadata and `player_pose.py`. It counts retained joints from the original archive in `data/raw/`. For the selected clips it also needs `1925299_dynamic_events.csv`.

```sh
python3 tools/export_web.py /path/to/desktop-project /path/to/match-event-csvs
```

## Window selection

[The scan results](analysis/showcase-ranking.csv) cover all 634 windows in the two original three-minute clips at one-second steps. The score assigns 65 points to observed pose quality, 15 to ball alignment and ground-height stability, 15 to football action, and 5 to tracking continuity. The carrier comes from a Dynamic Events possession. Nearby players are the closest two within six metres of the carrier, or of the traveling ball between possessions. The CSV uses start-inclusive, end-exclusive times relative to each source clip.

Both selected windows average over 25 of 29 measured joints for the ball carrier and nearby players, with zero complete pose dropouts in those groups. Neither window meets the original 2% limit on observations missing any of the ten bilateral knee, ankle, heel and toe landmarks. The selection accepts these partial observations. The player inspector counts retained source measurements before reconstruction.

To reproduce the ranking, install NumPy and supply both match archives, both prepared clips and both Dynamic Events CSVs.

```sh
python3 tools/scan_showcase.py /path/to/desktop-project /path/to/match-event-csvs analysis/showcase-ranking.csv
```

Data comes from [SkillCorner Open Data](https://github.com/SkillCorner/opendata) and [Body Pose](https://huggingface.co/datasets/SkillCorner/opendata-bodypose). The data license is in `dist/data/LICENSE.txt`. Barlow Semi Condensed uses the license in `dist/fonts/OFL.txt`.
