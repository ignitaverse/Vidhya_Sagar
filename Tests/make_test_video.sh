#!/bin/sh
# 40s, ~6.8 Mbps WebM (VP8) - high bitrate noise so a slow single connection cannot keep up (used by player_e2e.js)
ffmpeg -y -loglevel error -f lavfi -i "nullsrc=s=640x360:r=25:d=40,geq=random(1)*255:128:128" \
  -c:v libvpx -b:v 7M -minrate 7M -maxrate 7M -deadline realtime -cpu-used 8 -g 50 "${1:-/tmp/test.webm}"
echo "created ${1:-/tmp/test.webm}"
