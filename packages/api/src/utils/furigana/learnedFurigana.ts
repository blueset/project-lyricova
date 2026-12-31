import { FURIGANA, Lyrics } from "lyrics-kit/core";
import { kanaToHira } from "../kanaUtils.js";
import type { RubyPair } from "./rubySplit.js";

/** A stretch of a line that the reading engines give a single reading. */
export interface RubyRun {
  text: string;
  reading: string;
  /** The character after it, or a newline at the end of the line. */
  next: string;
  /** How the other engine reads it if they disagree. Empty if it can't. */
  secondOpinion?: string;
}

/** A line with furigana. Positions are UTF-16 offsets, as in LRCX files. */
export interface AnnotatedLine {
  text: string;
  labels: { start: number; end: number; reading: string }[];
}

/** A correction to the reading engine that enough annotated songs support. */
export interface LearnedFix {
  text: string;
  engineReading: string;
  /** As most songs write it, which can be in katakana. */
  reading: string;
  /** Following characters it is limited to; empty when it applies anywhere. */
  contexts: string[];
  songs: number;
  totalSongs: number;
}

/** What to read for a run, by its text, following character and reading. */
export type ReadingRules = Map<string, string>;

export interface SongReading {
  /** As most songs write it, which can be in katakana. */
  reading: string;
  songs: number;
  /**
   * Its share of the readings in songs, from 0 to 1. Where enough songs have
   * the same character after the word, only those count.
   */
  share: number;
}

export interface LearnedFurigana {
  fixes: LearnedFix[];
  rules: ReadingRules;
  /**
   * How songs read a word, the most likely reading first. The furigana of a
   * file that is being edited can be left out.
   */
  readings(text: string, next: string, exceptFile?: string): SongReading[];
  /** How most songs divide a reading, given in hiragana. */
  splits(text: string, reading: string): RubyPair[] | undefined;
}

const MIN_SONGS = 2;
const MIN_AGREEMENT = 0.6;
/** Songs with the same following character needed to go by those alone. */
const MIN_CONTEXT_SONGS = 3;
/** Files sharing this much of their annotated lyrics are the same song. */
const COVER_OVERLAP = 0.3;

const ANYWHERE = "";
const keyOf = (...parts: string[]) => parts.join("\t");
const isKana = (text: string) => /^[ぁ-ゖァ-ヶー]+$/u.test(text);

/** Lines with furigana in an LRCX file, with their readings as written. */
export function parseAnnotations(lrcx: string): AnnotatedLine[] {
  return new Lyrics(lrcx).lines.flatMap(({ content, attachments }) => {
    const labels = attachments.content[FURIGANA]?.attachment ?? [];
    if (!labels.length) return [];
    return {
      text: content,
      labels: labels.map(({ content: reading, range: [start, end] }) => ({
        start,
        end,
        reading: reading.normalize("NFKC").replace(/\s/gu, ""),
      })),
    };
  });
}

/** Number each file so that covers of the same song share a number. */
function groupCovers(
  annotated: Map<string, AnnotatedLine[]>,
): Map<string, number> {
  const files = [...annotated.values()];
  const groups = files.map((_, i) => i);
  const groupOf = (file: number): number =>
    groups[file] === file ? file : (groups[file] = groupOf(groups[file]));
  const lineSets = files.map((lines) => new Set(lines.map(({ text }) => text)));
  const filesWithLine = new Map<string, number[]>();

  lineSets.forEach((lines, file) => {
    const shared = new Map<number, number>();
    for (const line of lines) {
      const others = filesWithLine.get(line) ?? [];
      for (const other of others) {
        shared.set(other, (shared.get(other) ?? 0) + 1);
      }
      filesWithLine.set(line, [...others, file]);
    }
    for (const [other, count] of shared) {
      const smaller = Math.min(lines.size, lineSets[other].size);
      if (count >= COVER_OVERLAP * smaller) {
        groups[groupOf(other)] = groupOf(file);
      }
    }
  });
  return new Map([...annotated.keys()].map((file, i) => [file, groupOf(i)]));
}

/** How a stretch of the line was annotated, if the labels fit it exactly. */
function annotationOf(
  { text, labels }: AnnotatedLine,
  start: number,
  end: number,
): RubyPair[] | undefined {
  const pairs: RubyPair[] = [];
  let position = start;
  const addPlain = (until: number) => {
    const plain = text.slice(position, until);
    if (plain) pairs.push([plain, kanaToHira(plain)]);
  };
  for (const label of labels) {
    if (label.end <= start || label.start >= end) continue;
    if (label.start < position || label.end > end) return;
    addPlain(label.start);
    pairs.push([text.slice(label.start, label.end), label.reading]);
    position = label.end;
  }
  addPlain(end);
  // A kanji without a label is still a kanji here.
  return pairs.every(([, reading]) => isKana(reading)) ? pairs : undefined;
}

/**
 * Counts, for each key, how many different songs chose each value. The votes of
 * one file can be left out, though not those of other files of its song.
 */
class SongTally {
  #files = new Map<string, Map<string, Set<string>>>();
  #songOf: Map<string, number>;

  constructor(songOf: Map<string, number>) {
    this.#songOf = songOf;
  }

  add(key: string, value: string, file: string) {
    const values = this.#files.get(key) ?? new Map<string, Set<string>>();
    values.set(value, (values.get(value) ?? new Set()).add(file));
    this.#files.set(key, values);
  }

  #countSongsOf(files: Iterable<string>, except?: string): number {
    const songs = new Set<number>();
    for (const file of files) {
      if (file !== except) songs.add(this.#songOf.get(file)!);
    }
    return songs.size;
  }

  count(key: string, value: string, except?: string): number {
    const files = this.#files.get(key)?.get(value) ?? [];
    return this.#countSongsOf(files, except);
  }

  countSongs(key: string, except?: string): number {
    const values = this.#files.get(key)?.values() ?? [];
    return this.#countSongsOf(
      [...values].flatMap((files) => [...files]),
      except,
    );
  }

  /** The values of a key with their songs, the most common first. */
  ranking(key: string, except?: string): [value: string, songs: number][] {
    return Array.from(
      this.#files.get(key) ?? [],
      ([value, files]): [string, number] => [
        value,
        this.#countSongsOf(files, except),
      ],
    )
      .filter(([, songs]) => songs > 0)
      .sort(([, a], [, b]) => b - a);
  }

  /** Counts a song again for each value it chose. */
  countChoices(key: string, except?: string): number {
    return this.ranking(key, except).reduce((sum, [, songs]) => sum + songs, 0);
  }

  *favourites(): Generator<[key: string, value: string]> {
    for (const key of this.#files.keys()) yield [key, this.ranking(key)[0][0]];
  }
}

/**
 * Compare the engine's readings with annotated songs, and keep what several
 * songs agree on. One song's artistic reading is never enough.
 */
export function learnFurigana(
  files: Map<string, AnnotatedLine[]>,
  runsOf: (text: string) => (RubyRun & { start: number })[],
): LearnedFurigana {
  const songOf = groupCovers(files);
  // Readings are compared in hiragana, as the engine gives them.
  const readings = new SongTally(songOf);
  const corrections = new SongTally(songOf);
  const spellings = new SongTally(songOf);
  const splits = new SongTally(songOf);
  files.forEach((lines, file) => {
    for (const line of lines) {
      for (const { text, reading, next, start } of runsOf(line.text)) {
        const pairs = annotationOf(line, start, start + text.length);
        if (!pairs) continue;
        const spelling = pairs.map(([, part]) => part).join("");
        const annotated = kanaToHira(spelling);
        for (const context of [ANYWHERE, next]) {
          const place = keyOf(text, context);
          readings.add(place, annotated, file);
          corrections.add(keyOf(place, reading), annotated, file);
        }
        const word = keyOf(text, annotated);
        spellings.add(word, spelling, file);
        const split = pairs.map(([part, ruby]) => [part, kanaToHira(ruby)]);
        splits.add(word, JSON.stringify(split), file);
      }
    }
  });

  const favouriteSpellings = new Map(spellings.favourites());
  const rules: ReadingRules = new Map();
  const fixes = new Map<string, LearnedFix>();
  for (const [key, reading] of corrections.favourites()) {
    const total = corrections.countChoices(key);
    if (total < MIN_SONGS) continue;
    const [text, context, engineReading] = key.split("\t");
    const agreed = corrections.count(key, reading) >= MIN_AGREEMENT * total;
    if (!agreed || reading === engineReading) {
      // Remember where the engine is right: it overrides a general fix.
      rules.set(key, engineReading);
      continue;
    }
    const spelling = favouriteSpellings.get(keyOf(text, reading))!;
    rules.set(key, spelling);

    const id = keyOf(text, engineReading, reading);
    const fix = fixes.get(id);
    if (fix) {
      // The general rule comes first, so an empty list means "anywhere".
      if (fix.contexts.length) fix.contexts.push(context);
      continue;
    }
    const anywhere = keyOf(text, ANYWHERE, engineReading);
    fixes.set(id, {
      text,
      engineReading,
      reading: spelling,
      contexts: context === ANYWHERE ? [] : [context],
      songs: corrections.count(anywhere, reading),
      totalSongs: corrections.countSongs(anywhere),
    });
  }

  const favouriteSplits = new Map(splits.favourites());
  return {
    rules,
    fixes: [...fixes.values()].sort((a, b) => b.songs - a.songs),
    readings(text, next, exceptFile) {
      const anywhere = keyOf(text, ANYWHERE);
      const here = keyOf(text, next);
      const isEnough =
        readings.countSongs(here, exceptFile) >= MIN_CONTEXT_SONGS;
      const place = isEnough ? here : anywhere;
      const total = readings.countChoices(place, exceptFile);
      return readings
        .ranking(anywhere, exceptFile)
        .map(([reading, songs]) => ({
          reading: favouriteSpellings.get(keyOf(text, reading))!,
          songs,
          share: readings.count(place, reading, exceptFile) / total,
        }))
        .sort((a, b) => b.share - a.share);
    },
    splits(text, reading) {
      const pairs = favouriteSplits.get(keyOf(text, reading));
      return pairs === undefined ? undefined : JSON.parse(pairs);
    },
  };
}

/** The reading to use for a run, given which fixes are turned on. */
export function fixReading(
  rules: ReadingRules,
  { text, reading, next }: RubyRun,
  isEnabled: (text: string, engineReading: string, reading: string) => boolean,
): string {
  const fixed =
    rules.get(keyOf(text, next, reading)) ??
    rules.get(keyOf(text, ANYWHERE, reading)) ??
    reading;
  return fixed === reading || isEnabled(text, reading, fixed) ? fixed : reading;
}
