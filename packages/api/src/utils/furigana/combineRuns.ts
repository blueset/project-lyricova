import { kanaToHira } from "../kanaUtils.js";
import type { RubyRun } from "./learnedFurigana.js";
import { MAX_WORD_LENGTH } from "./rubySplit.js";

/** A stretch of a line with a reading, and where it starts. */
export type PlacedRun = Omit<RubyRun, "next"> & { start: number };

const isKana = (text: string) => /^[\p{sc=Hira}ー]+$/u.test(text);

/** How an engine reads a stretch of a line, if it can read all of it. */
function readingOf(
  line: string,
  runs: PlacedRun[],
  start: number,
  end: number,
): string | undefined {
  let reading = "";
  let position = start;
  const addPlain = (until: number) => {
    const plain = line.slice(position, until);
    reading += kanaToHira(plain.replaceAll(/[\p{P}\p{S}\s]/gu, ""));
  };
  for (const run of runs) {
    if (run.start < start || run.start >= end) continue;
    addPlain(run.start);
    reading += run.reading;
    position = run.start + run.text.length;
  }
  addPlain(end);
  return isKana(reading) ? reading : undefined;
}

/**
 * Combine how two engines read a line. The main engine decides, and the second
 * steps in where that has no reading. Words that they divide differently are
 * joined until both agree on where they start and end. If they never do, the
 * main engine reads the line alone.
 */
export function combineRuns(
  line: string,
  main: PlacedRun[],
  second: PlacedRun[],
): (RubyRun & { start: number })[] {
  const words: { start: number; end: number }[] = [];
  for (const { start, text } of [...main, ...second].sort(
    (a, b) => a.start - b.start,
  )) {
    const end = start + text.length;
    const last = words.at(-1);
    if (last && start < last.end) last.end = Math.max(last.end, end);
    else words.push({ start, end });
  }
  const isTooLong = words.some(
    ({ start, end }) => end - start > MAX_WORD_LENGTH,
  );
  if (isTooLong && second.length) return combineRuns(line, main, []);

  return words.flatMap(({ start, end }) => {
    const [mainReading, secondReading] = [main, second].map((runs) =>
      readingOf(line, runs, start, end),
    );
    const reading = mainReading ?? secondReading;
    if (!reading) return [];
    const [next = "\n"] = line.slice(end);
    const run = { start, text: line.slice(start, end), reading, next };
    if (mainReading === secondReading) return run;
    return { ...run, secondOpinion: (mainReading && secondReading) ?? "" };
  });
}
