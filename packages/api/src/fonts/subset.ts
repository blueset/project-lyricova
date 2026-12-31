import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { resolveFontFilePath } from "./server.js";
import type { FontManifestEntry } from "./manifest.js";
import type { SubsetCache } from "./subsetCache.js";

const run = promisify(execFile);
const options = [
  "--layout-features+=palt,locl,ss01,ss03,cv01",
  // Keep copyright and license records, not the original reserved family name.
  "--name-IDs=0,5,13,14",
];

export const subsetBody = z.strictObject({
  codepoints: z
    .array(
      z
        .int()
        .min(0)
        .max(0x10ffff)
        .refine((cp) => cp < 0xd800 || cp > 0xdfff),
    )
    .min(1)
    .max(8192)
    .transform((points) => [...new Set(points)].sort((a, b) => a - b)),
});

export async function subsetToolVersion() {
  const { stdout } = await run("hb-subset", ["--version"], { timeout: 5000 });
  return stdout.trim();
}

export function subsetRevision(sourceHash: string, version: string) {
  return createHash("sha256")
    .update(JSON.stringify([sourceHash, version, options]))
    .digest("hex");
}

export async function getFontSubset(
  entry: FontManifestEntry,
  revision: string,
  codepoints: number[],
  cache: SubsetCache,
) {
  if (!entry.subsetSha256) throw new Error("Not a font subset source");
  const key = createHash("sha256")
    .update(JSON.stringify([revision, codepoints]))
    .digest("hex");
  return cache.get(key, async () => {
    // HarfBuzz 12.3 rejects stdin for --unicodes-file. A private file also
    // keeps the song's repertoire out of process arguments and error logs.
    await using directory = await mkdtempDisposable(
      join(tmpdir(), "lyricova-subset-"),
    );
    const unicodeFile = join(directory.path, "unicodes");
    await writeFile(
      unicodeFile,
      codepoints.map((cp) => cp.toString(16)).join("\n") + "\n",
      { mode: 0o600 },
    );
    const { stdout } = await run(
      "hb-subset",
      [
        resolveFontFilePath(entry),
        ...options,
        `--unicodes-file=${unicodeFile}`,
        "-o",
        "-",
      ],
      { encoding: "buffer", timeout: 5000, maxBuffer: 16 * 1024 * 1024 },
    );
    const signature =
      entry.contentType === "font/otf" ? 0x4f54544f : 0x00010000;
    if (stdout.length < 12 || stdout.readUInt32BE(0) !== signature) {
      throw new Error("HarfBuzz returned an invalid font subset");
    }
    return stdout;
  });
}
