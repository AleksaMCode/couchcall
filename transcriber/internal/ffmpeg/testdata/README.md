# Test files

## `interview.mkv`

Fifteen seconds of a real video, with a picture and a voice, for the test that takes the sound out of a video.

- **What it is:** "NASA Astronaut Don Pettit Talks with Neil deGrasse Tyson's 'Star Talk' – April 3, 2025", an in-flight interview recorded on the International Space Station. NASA ID `iss072m260931539`.
- **Author:** NASA Johnson Space Center.
- **Where it is from:** <https://commons.wikimedia.org/wiki/File:NASA_Astronaut_Don_Pettit_Talks_with_Neil_deGrasse_Tyson%E2%80%99s_%E2%80%9CStar_Talk%E2%80%9D_%E2%80%93_April_3,_2025_(iss072m260931539).webm>
- **Rights, as that page states them:** "This file is in the public domain in the United States because it was solely created by NASA."
- **Which part:** 2:25 to 2:40 of the original, where only the astronaut speaks. Checked on 2026-12-24.

It was cut and made small with:

```sh
ffmpeg -ss 145 -t 15 -i original.webm -map 0:v:0 -map 0:a:0 \
  -vf scale=320:180 -r 24 -c:v libx264 -preset veryslow -crf 36 \
  -c:a aac -b:a 48k -ac 1 -map_metadata -1 -map_chapters -1 interview.mkv
```