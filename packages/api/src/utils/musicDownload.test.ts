import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { saveMusicDownload } from "./musicDownload.js";
import { probeMediaFile } from "./mp3Normalization.js";

vi.mock("./mp3Normalization.js", () => ({ probeMediaFile: vi.fn() }));

let root: string;
const filename = "Example.mp3";
const download = (output: string) => writeFile(output, "new");

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "lyricova-download-"));
  vi.mocked(probeMediaFile).mockResolvedValue({
    streams: [{ codec_type: "audio" }],
    format: { format_name: "mp3" },
  });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it("does not invoke the downloader on a protected file, even for metadata", async () => {
  const target = path.join(root, filename);
  await writeFile(target, "original");
  const run = vi.fn(download);
  await expect(saveMusicDownload(root, filename, false, run)).rejects.toThrow(
    "already exists",
  );
  expect(run).not.toHaveBeenCalled();
  expect(await readFile(target, "utf8")).toBe("original");
});

it("preserves a competing download that finishes first", async () => {
  const target = path.join(root, filename);
  await expect(
    saveMusicDownload(root, filename, false, async (output) => {
      await download(output);
      await writeFile(target, "first");
    }),
  ).rejects.toThrow("already exists");
  expect(await readFile(target, "utf8")).toBe("first");
  expect(await readdir(root)).toEqual([filename]);
});

it("keeps the original until a replacement is downloaded and verified", async () => {
  const target = path.join(root, filename);
  await writeFile(target, "original");
  await expect(
    saveMusicDownload(root, filename, true, async (output) => {
      await writeFile(`${output}.part`, "partial");
      throw new Error("Download failed");
    }),
  ).rejects.toThrow("Download failed");
  vi.mocked(probeMediaFile).mockRejectedValueOnce(new Error("No output"));
  await expect(
    saveMusicDownload(root, filename, true, download),
  ).rejects.toThrow("Could not verify the downloaded MP3");
  vi.mocked(probeMediaFile).mockResolvedValueOnce({
    streams: [{ codec_type: "video" }],
    format: { format_name: "mp4" },
  });
  await expect(
    saveMusicDownload(root, filename, true, download),
  ).rejects.toThrow("not MP3 audio");
  expect(await readFile(target, "utf8")).toBe("original");
  await saveMusicDownload(root, filename, true, download);
  expect(await readFile(target, "utf8")).toBe("new");
  expect(await readdir(root)).toEqual([filename]);
});

it("publishes the literal filename in a library subdirectory", async () => {
  const name = "100% of %(title)s.mp3";
  await saveMusicDownload(root, path.join("Album", name), false, download);
  expect(await readdir(path.join(root, "Album"))).toEqual([name]);
});

it("keeps staging and publishing inside the library", async () => {
  const library = path.join(root, "music");
  const sibling = path.join(root, "other");
  await mkdir(library);
  await mkdir(sibling);
  await symlink(sibling, path.join(library, "outside"), "junction");
  const run = vi.fn(download);
  for (const name of [
    path.join(sibling, filename),
    path.join("..", "other", filename),
    path.join("outside", "Album", filename),
  ]) {
    await expect(saveMusicDownload(library, name, true, run)).rejects.toThrow(
      "inside the music directory",
    );
  }
  expect(run).not.toHaveBeenCalled();
  expect(await readdir(sibling)).toEqual([]);
});
