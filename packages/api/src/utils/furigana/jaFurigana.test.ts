import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type * as jaFurigana from "./jaFurigana.js";

let directory: string;
let readWithJaFurigana: typeof jaFurigana.readWithJaFurigana;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "lyricova-ja-furigana-"));
  vi.stubEnv("PATH", `${directory}:/usr/bin:/bin`);
  vi.resetModules();
  ({ readWithJaFurigana } = await import("./jaFurigana.js"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(directory, { recursive: true });
});

/** Install a program in place of ja-furigana, written as a shell script. */
async function install(script: string) {
  const program = join(directory, "furigana");
  await writeFile(program, `#!/bin/sh\ncd "${directory}"\n${script}\n`);
  await chmod(program, 0o755);
}

/** Writes lyrics as ja-furigana does, but knows only two words. */
const twoWords = String.raw`tr -d '\r' | sed -e 's/[\\{|}]/\\&/g' \
  -e 's/明日/{明日|あした}/g' -e 's/空/{空|そら}/g'`;

it("tells which parts of each line have a reading", async () => {
  await install(`echo "$@" > arguments\n${twoWords}`);
  await expect(readWithJaFurigana(["明日の空", "", "かな"])).resolves.toEqual([
    [
      { text: "明日", reading: "あした" },
      { text: "の" },
      { text: "空", reading: "そら" },
    ],
    [],
    [{ text: "かな" }],
  ]);
  await expect(readFile(join(directory, "arguments"), "utf8")).resolves.toBe(
    "lookup --batch --mode ruby\n",
  );
});

it("reads lyrics that contain its own markup", async () => {
  await install(twoWords);
  await expect(readWithJaFurigana(["{a|b}\\空"])).resolves.toEqual([
    [{ text: "{a|b}\\" }, { text: "空", reading: "そら" }],
  ]);
});

it("skips a line that comes back different, apart from its end", async () => {
  await install(`${twoWords} -e 's/Ａ/A/g'`);
  await expect(readWithJaFurigana(["空Ａ", "空\r"])).resolves.toEqual([
    null,
    [{ text: "空", reading: "そら" }],
  ]);
});

it("reads nothing where it isn't installed, and says so once", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await expect(readWithJaFurigana(["空", "空"])).resolves.toEqual([null, null]);
  await expect(readWithJaFurigana(["空"])).resolves.toEqual([null]);
  expect(warn).toHaveBeenCalledOnce();
});

it.each([
  ["crashes", `${twoWords}\nexit 101`],
  ["doesn't read its input", "exit 1"],
  ["loses a line", `${twoWords} | tail -n 1`],
])("reads nothing if it %s, and reports that", async (_, script) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await install(script);
  // More than fits in the pipe to a program that doesn't read it.
  const lines = Array<string>(50_000).fill("空");
  await expect(readWithJaFurigana(lines)).resolves.toEqual(
    lines.map(() => null),
  );
  expect(log).toHaveBeenCalledOnce();
});

it("runs one at a time, as each needs about 100 MB", async () => {
  await install(`echo start >> log\nsleep 0.05\n${twoWords}\necho end >> log`);
  await Promise.all(
    ["空", "空", "空"].map((line) => readWithJaFurigana([line])),
  );
  await expect(readFile(join(directory, "log"), "utf8")).resolves.toBe(
    "start\nend\n".repeat(3),
  );
});
