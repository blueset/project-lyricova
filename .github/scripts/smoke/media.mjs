import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  isMp3ConstantBitrate,
  normalizeMp3ConstantBitrate,
  probeMediaFile,
} from "./dist/utils/mp3Normalization.js";
import {
  writeMusicFileCover,
  writeMusicFileLyrics,
} from "./dist/utils/embeddedTags.js";
import ffmetadata from "./dist/utils/ffmetadata.js";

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
const cover = "/tmp/cover.webp";
ffmpeg("-f", "lavfi", "-i", "color=c=blue:s=16x16", "-frames:v", "1", cover);
writeFileSync("/tmp/invalid.png", "not an image");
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
    // A larger back image must survive and must not win over the new front.
    ffmpeg(
      "-f",
      "lavfi",
      "-i",
      "color=c=red:s=32x32",
      "-frames:v",
      "1",
      "/tmp/back.png",
    );
    const addOtherTags = [
      "import sys",
      "from pathlib import Path",
      "from mutagen.id3 import APIC, ID3, PictureType, USLT",
      "tags = ID3(sys.argv[1])",
      'tags.add(USLT(lang="jpn", desc="", text="別の歌詞"))',
      'tags.add(APIC(mime="image/png", type=PictureType.COVER_BACK, data=Path("/tmp/back.png").read_bytes()))',
      "tags.save()",
    ].join("\n");
    execFileSync(process.env.MUTAGEN_PYTHON, ["-I", "-c", addOtherTags, path]);
    await ffmetadata.readAsync(path, { coverUrl: "/tmp/legacy-cover.png" });
    assert.equal(
      (await probeMediaFile("/tmp/legacy-cover.png")).streams[0].width,
      32,
    );
  }

  const audio = () =>
    ffmpeg("-i", path, "-map", "0:a:0", "-c", "copy", "-f", "data", "-");
  const before = audio();
  await writeMusicFileLyrics(path, lyrics);
  await writeMusicFileCover(path, cover);
  const tagged = await probeMediaFile(path);
  assert.equal(tagged.format.format_name, ext);
  assert.equal(tagged.format.tags[key], lyrics);
  assert.ok(
    tagged.streams.some(
      (s) => s.codec_name === "png" && s.disposition.attached_pic,
    ),
  );
  assert.deepEqual(audio(), before);

  const verified = readFileSync(path);
  await assert.rejects(writeMusicFileCover(path, "/tmp/invalid.png"));
  assert.deepEqual(readFileSync(path), verified);

  writeFileSync("/tmp/track.lrc", lyrics);
  await writeMusicFileLyrics(path, null);
  assert.equal(existsSync("/tmp/track.lrc"), false);
  const cleared = await probeMediaFile(path);
  assert.equal(cleared.format.tags?.[key], undefined);
  if (ext === "mp3") {
    assert.equal(cleared.format.tags["lyrics-jpn"], "別の歌詞");
    assert.ok(
      cleared.streams.some((s) => s.width === 32 && s.disposition.attached_pic),
    );
  }
  const coverUrl = `/tmp/${ext}-cover.png`;
  await ffmetadata.readAsync(path, { coverUrl });
  assert.equal((await probeMediaFile(coverUrl)).streams[0].width, 16);
  assert.deepEqual(audio(), before);
}

writeFileSync("/tmp/invalid.mp3", "not audio");
writeFileSync("/tmp/invalid.lrc", lyrics);
await assert.rejects(writeMusicFileLyrics("/tmp/invalid.mp3", null));
assert.ok(existsSync("/tmp/invalid.lrc"));
