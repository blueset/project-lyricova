import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { createAnnotationReader } from "./annotatedFiles.js";

const lrcx = (text: string, label: string) =>
  `[00:01.000]${text}\n[00:01.000][fu]${label}`;

async function library(files: Record<string, string>) {
  const dir = await mkdtemp(join(tmpdir(), "lyricova-annotations-"));
  onTestFinished(() => rm(dir, { recursive: true }));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(dir, name), content);
  }
  return (name: string) => join(dir, name);
}

it("reads the furigana next to each music file", async () => {
  const at = await library({
    "sky.lrcx": lrcx("空", "<そら,0,1>"),
    "plain.lrcx": "[00:01.000]空",
    "sea.lrc": "[00:01.000]海",
  });
  const read = createAnnotationReader();
  await expect(
    read(["sky.mp3", "plain.flac", "sea.mp3", "missing.mp3"].map(at)),
  ).resolves.toEqual(
    new Map([
      [
        at("sky.lrcx"),
        [{ text: "空", labels: [{ start: 0, end: 1, reading: "そら" }] }],
      ],
    ]),
  );
});

it("reads lyrics shared by two formats of a song once", async () => {
  const at = await library({ "sky.lrcx": lrcx("空", "<そら,0,1>") });
  const read = createAnnotationReader();
  const files = ["sky.mp3", "sky.flac"].map(at);
  const songs = await read(files);
  expect(songs.size).toBe(1);
  expect(await read(files)).toBe(songs);
});

it("notices edits and removals between reads", async () => {
  const at = await library({
    "a.lrcx": lrcx("空", "<そら,0,1>"),
    "b.lrcx": lrcx("海", "<うみ,0,1>"),
  });
  const read = createAnnotationReader();
  const files = ["a.mp3", "b.mp3"].map(at);
  const songs = await read(files);
  // The same map tells callers that they have nothing new to learn.
  expect(await read(files)).toBe(songs);

  await writeFile(at("a.lrcx"), lrcx("空", "<から,0,1>"));
  await utimes(at("a.lrcx"), new Date(), new Date(Date.now() + 5000));
  await rm(at("b.lrcx"));
  expect([...(await read(files)).values()]).toEqual([
    [{ text: "空", labels: [{ start: 0, end: 1, reading: "から" }] }],
  ]);
});

it("skips a file it cannot parse without losing the others", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => log.mockRestore());
  const at = await library({
    "broken.lrcx": lrcx("空", "<そら,1,1>"),
    "sea.lrcx": lrcx("海", "<うみ,0,1>"),
  });
  const read = createAnnotationReader();
  const files = ["broken.mp3", "sea.mp3"].map(at);
  await expect(read(files)).resolves.toHaveLength(1);
  await read(files);
  expect(log).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("broken.lrcx"),
    expect.any(Error),
  );
});
