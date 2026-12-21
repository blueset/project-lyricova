import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import {
  isMp3ConstantBitrate,
  normalizeMp3ConstantBitrate,
  probeMediaFile,
} from "./dist/utils/mp3Normalization.js";
import { writeMusicFileLyrics } from "./dist/utils/musicFileLyrics.js";

function ffmpeg(...args) {
  return execFileSync("ffmpeg", ["-nostdin", "-loglevel", "error", ...args]);
}

ffmpeg(
  "-f",
  "lavfi",
  "-i",
  "sine=duration=1",
  "-metadata",
  "title=fixture",
  "/tmp/in.mp3",
);
await normalizeMp3ConstantBitrate("/tmp/in.mp3", "/tmp/out.mp3", 128);
assert.equal(await isMp3ConstantBitrate("/tmp/out.mp3", 128), true);
assert.equal(
  (await probeMediaFile("/tmp/out.mp3")).format.tags.title,
  "fixture",
);

const lyrics = "[00:00.00]星 🎶\n[00:00.50]Second";
for (const ext of ["mp3", "aiff", "flac"]) {
  const path = `/tmp/track.${ext}`;
  const key = ext === "flac" ? "LYRICS" : "lyrics-eng";
  ffmpeg(
    "-i",
    "/tmp/out.mp3",
    "-metadata",
    `${key}=old`,
    ...(ext === "aiff" ? ["-write_id3v2", "1"] : []),
    path,
  );
  if (ext === "mp3") {
    const addTranslation = [
      "import sys",
      "from mutagen.id3 import ID3, USLT",
      "tags = ID3(sys.argv[1])",
      'tags.add(USLT(lang="jpn", desc="", text="別の歌詞"))',
      "tags.save()",
    ].join("\n");
    execFileSync(process.env.MUTAGEN_PYTHON, [
      "-I",
      "-c",
      addTranslation,
      path,
    ]);
  }

  const audio = () =>
    ffmpeg("-i", path, "-map", "0:a:0", "-c", "copy", "-f", "data", "-");
  const before = audio();
  await writeMusicFileLyrics(path, lyrics);
  const tagged = await probeMediaFile(path);
  assert.equal(tagged.format.format_name, ext);
  assert.equal(tagged.format.tags[key], lyrics);
  assert.deepEqual(audio(), before);

  writeFileSync("/tmp/track.lrc", lyrics);
  await writeMusicFileLyrics(path, null);
  assert.equal(existsSync("/tmp/track.lrc"), false);
  const cleared = await probeMediaFile(path);
  assert.equal(cleared.format.tags?.[key], undefined);
  if (ext === "mp3")
    assert.equal(cleared.format.tags["lyrics-jpn"], "別の歌詞");
  assert.deepEqual(audio(), before);
}

writeFileSync("/tmp/invalid.mp3", "not audio");
writeFileSync("/tmp/invalid.lrc", lyrics);
await assert.rejects(writeMusicFileLyrics("/tmp/invalid.mp3", null));
assert.ok(existsSync("/tmp/invalid.lrc"));
