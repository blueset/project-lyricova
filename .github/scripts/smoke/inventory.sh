#!/bin/sh
set -eu

node --version
test "$(node --version)" = "$EXPECTED_NODE"
./node_modules/.bin/concurrently --version
deno --version
"$YTDLP_PATH" --version
furigana --version
dpkg-query -W ffmpeg mecab mecab-ipadic-utf8 python3 libc6
for tool in npm npx corepack yarn rustc cargo wasm-pack gcc make; do
  if command -v "$tool"; then
    echo "Unexpected build tool in runtime: $tool" >&2
    exit 1
  fi
done

echo "猫が走る" | mecab -Owakati | grep -F "猫 が 走る"
ffmpeg -nostdin -loglevel error -f lavfi -i anullsrc=r=44100:cl=mono -t 1 /tmp/source.mp3
"$YTDLP_PATH" --ignore-config --quiet --enable-file-urls -o /tmp/copy.mp3 file:///tmp/source.mp3
cmp /tmp/source.mp3 /tmp/copy.mp3
ffprobe -loglevel error -show_entries stream=codec_name -of csv=p=0 /tmp/copy.mp3 | grep -x mp3
