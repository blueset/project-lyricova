import type {
  FuriganaReading,
  FuriganaWord,
} from "@lyricova/components/gql/schema";
import { kanaToHira } from "@lyricova/components/utils/kanaUtils";
import { compact, isEqual, upperFirst } from "lodash";
import type { RangeAttributeLabelJSON } from "lyrics-kit/core";
import {
  groupsToLabels,
  labelsToGroups,
  replaceLabels,
} from "./applyFuriganaMappings";
import { matchRomaji, type ComparedPart } from "./romajiMatching";
import { kanaToRomaji, pronunciation, soundsOf } from "./romajiSounds";

type Range = [start: number, end: number];

/** A line with its furigana, and what is known about its words. */
export interface FuriganaLine {
  content: string;
  labels: RangeAttributeLabelJSON[];
  words: FuriganaWord[];
  /** Its furigana next to the romaji. Empty if the romaji lacks this line. */
  comparison: ComparedPart[];
}

/** Why some furigana needs a look. */
export interface Doubt {
  /** Whether it is probably wrong, not just one of several common readings. */
  isStrong: boolean;
  reason: string;
}

/** A way to read a word that can be chosen in the editor. */
export interface ReadingChoice extends Pick<
  FuriganaReading,
  "segments" | "songs"
> {
  reading: string;
  isCurrent: boolean;
  isFromRomaji: boolean;
}

/** With fewer songs in agreement, a reading is wrong more than 1 in 8 times. */
const MIN_SHARE = 0.8;
/** If this many songs all agree, it doesn't matter that the engines don't. */
const ENOUGH_SONGS = 3;

const contains = (outer: Range, inner: Range) =>
  outer[0] <= inner[0] && inner[1] <= outer[1];
const overlaps = (a: Range, b: Range) => a[0] < b[1] && b[0] < a[1];
const rangeOf = ({ leftIndex, rightIndex }: FuriganaWord): Range => [
  leftIndex,
  rightIndex,
];

const isKana = (text: string) => /^[\p{sc=Hira}\p{sc=Kana}ー]+$/u.test(text);
const readingOf = (segments: string[][]) =>
  segments.map(([, reading]) => reading).join("");
const isSameReading = (a: string, b: string) => kanaToHira(a) === kanaToHira(b);
const soundOf = (reading: string) =>
  pronunciation(soundsOf(kanaToRomaji(reading)));

/** The furigana within a range, or nothing if some of it covers more. */
export function groupsIn(
  { content, labels }: FuriganaLine,
  range: Range,
): [text: string, furigana: string][] | undefined {
  const inside = labels.filter((label) => overlaps(label.range, range));
  if (!inside.every((label) => contains(range, label.range))) return;
  const [start, end] = range;
  return labelsToGroups(
    content.slice(start, end),
    inside.map(({ content, range: [from, to] }) => ({
      content,
      range: [from - start, to - start],
    })),
  );
}

/** How a range is read now, if all of it has a reading in kana. */
function readingIn(line: FuriganaLine, range: Range): string | undefined {
  const reading = readingOf(groupsIn(line, range) ?? []);
  return isKana(reading) ? reading : undefined;
}

/** What the romaji has for a range, if that is something else in kana. */
function romajiIn(
  { content, comparison }: FuriganaLine,
  range: Range,
): string[][] | undefined {
  const parts = comparison.filter((part) => overlaps(part.range, range));
  const segments = parts.map(({ range, reading, instead = reading }) => [
    content.slice(...range),
    instead,
  ]);
  const isUsable =
    parts.some(({ instead }) => instead !== undefined) &&
    parts.every((part) => contains(range, part.range)) &&
    segments.every(([, reading]) => isKana(reading));
  return isUsable ? segments : undefined;
}

function doubtFromRomaji(
  { comparison }: FuriganaLine,
  range: Range,
): Doubt | undefined {
  const part = comparison.find((part) => contains(part.range, range));
  if (part?.instead === undefined) return;
  return {
    isStrong: true,
    reason: part.instead
      ? `VocaDB has ${part.instead}`
      : "VocaDB leaves this out",
  };
}

function doubtFromSongs(line: FuriganaLine, range: Range): Doubt | undefined {
  const word = line.words.find((word) => contains(rangeOf(word), range));
  const current = word && readingIn(line, rangeOf(word));
  if (!current) return;
  const {
    songs = 0,
    share = 0,
    disputed = false,
  } = word.readings.find(({ segments }) =>
    isSameReading(readingOf(segments), current),
  ) ?? {};
  const isInSongs = word.readings.some(({ songs }) => songs > 0);
  const isRare = isInSongs && share < MIN_SHARE;
  const isDisputed = disputed && !(share === 1 && songs >= ENOUGH_SONGS);
  if (!isRare && !isDisputed) return;

  const agreed = share ? `${Math.round(100 * share)}%` : "none";
  const reasons = [
    isDisputed && "MeCab disagrees with ja-furigana",
    isRare && `${agreed} of your other songs read it this way here`,
  ];
  return {
    // One doubt can be harmless, but rarely two.
    isStrong: share === 0 || (isRare && isDisputed),
    reason: upperFirst(compact(reasons).join(", and ")),
  };
}

/**
 * Find the furigana that needs a look, by where it starts. The romaji decides
 * for the lines it has, and your songs for the others.
 */
export function findDoubts(line: FuriganaLine): Map<number, Doubt> {
  const doubtAbout = line.comparison.length ? doubtFromRomaji : doubtFromSongs;
  return new Map(
    line.labels.flatMap(({ range }): [number, Doubt][] => {
      const doubt = doubtAbout(line, range);
      return doubt ? [[range[0], doubt]] : [];
    }),
  );
}

export const doubtStyle = (doubt: Doubt | undefined) =>
  doubt && (doubt.isStrong ? "text-error-foreground" : "text-info-foreground");

/** Split text without furigana into words in kanji and what is around them. */
export function splitUnread(
  { content, words }: FuriganaLine,
  [start, end]: Range,
): { text: string; range: Range; isKanji: boolean }[] {
  const wordEdges = new Set(words.flatMap(rangeOf));
  const parts: ReturnType<typeof splitUnread> = [];
  let position = start;
  for (const char of content.slice(start, end)) {
    const isKanji = /\p{sc=Han}/u.test(char);
    const isNewWord = isKanji && wordEdges.has(position);
    const last = parts.at(-1);
    position += char.length;
    if (last?.isKanji === isKanji && !isNewWord) {
      last.text += char;
      last.range[1] = position;
    } else {
      const range: Range = [position - char.length, position];
      parts.push({ text: char, range, isKanji });
    }
  }
  return parts;
}

/** The word that some furigana belongs to, or just the furigana's own text. */
export function wordAround(line: FuriganaLine, range: Range): Range {
  const word = line.words.map(rangeOf).find((word) => contains(word, range));
  return word && groupsIn(line, word) ? word : range;
}

/** The ways to read a word, starting with what the romaji has. */
export function readingChoices(
  line: FuriganaLine,
  range: Range,
): ReadingChoice[] {
  const current = readingIn(line, range);
  const romaji = romajiIn(line, range);
  const toChoice = ({
    segments,
    songs,
  }: Pick<FuriganaReading, "segments" | "songs">): ReadingChoice => {
    const reading = readingOf(segments);
    return {
      segments,
      reading,
      songs,
      isCurrent: !!current && isSameReading(reading, current),
      isFromRomaji: !!romaji && soundOf(reading) === soundOf(readingOf(romaji)),
    };
  };
  const word = line.words.find((word) => isEqual(rangeOf(word), range));
  const choices = (word?.readings ?? []).map(toChoice);
  if (romaji && !choices.some(({ isFromRomaji }) => isFromRomaji)) {
    choices.push(toChoice({ segments: romaji, songs: 0 }));
  }
  return choices.toSorted(
    (a, b) => Number(b.isFromRomaji) - Number(a.isFromRomaji),
  );
}

/**
 * Where the engines disagree on a word in generated furigana, use what the
 * romaji has for it, if that is a known reading.
 */
export function settleDisputes(
  lines: [text: string, furigana: string][][],
  words: FuriganaWord[][],
  romaji: string,
): [text: string, furigana: string][][] {
  const comparisons = matchRomaji(lines, romaji);
  return lines.map((groups, i) => {
    const line: FuriganaLine = {
      content: groups.map(([text]) => text).join(""),
      labels: groupsToLabels(groups),
      words: words[i] ?? [],
      comparison: comparisons[i],
    };
    let { labels } = line;
    for (const word of line.words) {
      if (!word.readings.some(({ disputed }) => disputed)) continue;
      const range = rangeOf(word);
      const heard = romajiIn(line, range);
      if (!heard) continue;
      const target = readingOf(heard);
      const exact = word.readings.find(({ segments }) =>
        isSameReading(readingOf(segments), target),
      );
      const similar = word.readings.filter(
        ({ segments }) => soundOf(readingOf(segments)) === soundOf(target),
      );
      const known = exact ?? (similar.length === 1 ? similar[0] : undefined);
      if (known) {
        const segments = known.segments as [string, string][];
        labels = replaceLabels(labels, range, segments);
      }
    }
    return labelsToGroups(line.content, labels);
  });
}
