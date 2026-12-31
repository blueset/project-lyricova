import { execFile } from "node:child_process";
import { promisify } from "node:util";
import _ from "lodash";
import pLimit from "p-limit";

// https://github.com/RyuuNeko1107/ja-furigana
// It is a separate program, installed by the Dockerfile.

/** A part of a line, with its reading unless it is read as it is written. */
export interface ReadPart {
  text: string;
  reading?: string;
}

const run = promisify(execFile);
const inTurn = pLimit(1);
const warnOnce = _.once(() =>
  console.warn("ja-furigana isn't installed, so only MeCab reads furigana."),
);

/** Parts with a reading are written as `{空|そら}`. */
const partPattern = /\{((?:\\.|[^\\{|}])*)\|([^{|}]*)\}|(?:\\.|[^\\{|}])+/gsu;
const unescape = (text: string) => text.replaceAll(/\\(.)/gsu, "$1");

const parseLine = (output: string): ReadPart[] =>
  Array.from(output.matchAll(partPattern), ([plain, text, reading]) =>
    text === undefined
      ? { text: unescape(plain) }
      : { text: unescape(text), reading },
  );

/** Read lines with ja-furigana. A line it can't be used for is null. */
export async function readWithJaFurigana(
  lines: string[],
): Promise<(ReadPart[] | null)[]> {
  try {
    const { stdout } = await inTurn(() => {
      const running = run("furigana", ["lookup", "--batch", "--mode", "ruby"], {
        maxBuffer: Infinity,
      });
      // If it stops early, it fails anyway.
      running.child.stdin!.on("error", () => {});
      running.child.stdin!.end(lines.map((line) => `${line}\n`).join(""));
      return running;
    });
    const outputs = stdout.split("\n").slice(0, -1);
    if (outputs.length !== lines.length) {
      throw new Error(`Got ${outputs.length} of ${lines.length} lines back`);
    }
    return outputs.map((output, i) => {
      const parts = parseLine(output);
      const text = parts.map((part) => part.text).join("");
      return text.trimEnd() === lines[i].trimEnd() ? parts : null;
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") warnOnce();
    else console.error("ja-furigana failed:", error);
    return lines.map(() => null);
  }
}
