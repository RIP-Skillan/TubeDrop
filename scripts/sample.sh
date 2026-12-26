#!/bin/sh
# Rebuild our short offline example. Requires Inkscape and FFmpeg with libvpx + libopus.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
inkscape public/drop.svg -w 480 -o "$tmp/drop.png"
inkscape public/cloud.svg -w 230 -o "$tmp/cloud.png"
ffmpeg -v error -y -f lavfi -i color=0xc3e9ff:s=1280x720:r=24:d=6 \
    -i "$tmp/drop.png" -i "$tmp/cloud.png" \
    -f lavfi -i anoisesrc=c=pink:a=0.14:r=48000:d=6:seed=11 \
    -filter_complex "
       [2:v]split[c1][c2];
       [0:v][c1]overlay=100:610-125*t[a];
       [a][c2]overlay=930:840-130*t[b];
       [b][1:v]overlay=400+50*sin(1.0472*t):68+53*t-7*t*t[v];
       [3:a]lowpass=f=1100,tremolo=f=0.5:d=0.6,afade=in:d=1,afade=out:st=5:d=1[s]" \
    -map '[v]' -map '[s]' -c:v libvpx-vp9 -speed 4 -threads 4 -row-mt 1 -crf 24 -b:v 0 \
    -pix_fmt yuv420p -c:a libopus -b:a 128k -shortest sample.webm
