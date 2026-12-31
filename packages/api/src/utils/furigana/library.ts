import { eq, inArray, isNotNull, sql } from "drizzle-orm";
import _ from "lodash";
import pLimit from "p-limit";
import { db } from "../../drizzle/client.js";
import {
  FuriganaFixes,
  FuriganaMappings,
  MusicFiles,
} from "../../drizzle/schema.js";
import { kanaToHira } from "../kanaUtils.js";
import { fullPathOf } from "../musicFileScan.js";
import { findRubyRuns } from "../transliterate.js";
import { swapExt } from "../path.js";
import {
  createAnnotationReader,
  type AnnotatedFiles,
} from "./annotatedFiles.js";
import {
  fixReading,
  learnFurigana,
  type LearnedFix,
  type LearnedFurigana,
  type RubyRun,
  type SongReading,
} from "./learnedFurigana.js";
import {
  loadRubyDictionary,
  searchSplit,
  withoutPlainRuby,
  type RubyPair,
} from "./rubySplit.js";
import { findNewWords, savedSplit } from "./savedSplits.js";

export interface FuriganaFix extends LearnedFix {
  /** Whether JMdict or KANJIDIC2 has this reading for the word. */
  listed: boolean;
  enabled: boolean;
}

/** A way to read a word, divided between its kanji. */
export interface FuriganaReading extends Omit<SongReading, "reading"> {
  segments: RubyPair[];
  /**
   * Whether it is what gets generated, although the engines disagree and songs
   * don't settle it.
   */
  disputed: boolean;
}

/** A word that gets furigana, and where it is in its line. */
export interface FuriganaWord {
  start: number;
  end: number;
  readings: FuriganaReading[];
}

/** How many readings to offer, unless songs and engines use more. */
const MAX_READINGS = 5;

type EngineRuns = Awaited<ReturnType<typeof findRubyRuns>>[number];

const readAnnotations = createAnnotationReader();
/** The engines' answer for a line never changes while the API runs. */
const engineRuns = new Map<string, EngineRuns>();
const inTurn = pLimit(1);
let latest: { files: AnnotatedFiles; learned: LearnedFurigana } | undefined;

async function learnFrom(files: AnnotatedFiles): Promise<LearnedFurigana> {
  const newLines = new Set<string>();
  for (const { text } of [...files.values()].flat()) {
    if (!engineRuns.has(text)) newLines.add(text);
  }
  const lines = [...newLines];
  const runs = await findRubyRuns(lines);
  lines.forEach((line, i) => engineRuns.set(line, runs[i]));
  return learnFurigana(files, (text) => engineRuns.get(text) ?? []);
}

/** What saved lyrics teach, learned again only when some have changed. */
function learnedFurigana(): Promise<LearnedFurigana> {
  return inTurn(async () => {
    const musicFiles = await db
      .select({ path: MusicFiles.path })
      .from(MusicFiles)
      .where(isNotNull(MusicFiles.path))
      .orderBy(MusicFiles.id);
    const files = await readAnnotations(
      musicFiles.flatMap(({ path }) => (path === null ? [] : fullPathOf(path))),
    );
    if (latest?.files !== files) {
      latest = { files, learned: await learnFrom(files) };
    }
    return latest.learned;
  });
}

/** Fixes start on when a dictionary lists the reading, and off otherwise. */
async function loadFixSwitches() {
  const [dictionary, choices] = await Promise.all([
    loadRubyDictionary(),
    db.select().from(FuriganaFixes),
  ]);
  return (text: string, engineReading: string, spelling: string) => {
    const reading = kanaToHira(spelling);
    const listed = dictionary.lists(text, reading);
    const choice = choices.find(
      (fix) =>
        fix.text === text &&
        fix.engineReading === engineReading &&
        fix.reading === reading,
    );
    return { listed, enabled: choice?.enabled ?? listed };
  };
}

/** What songs teach, or nothing if learning fails, with the dictionaries. */
async function loadKnowledge() {
  const [learned, dictionary] = await Promise.all([
    learnedFurigana().catch((error): LearnedFurigana => {
      console.error("Can't learn from saved furigana:", error);
      return learnFurigana(new Map(), () => []);
    }),
    loadRubyDictionary(),
  ]);
  function automaticSplit(text: string, spelling: string) {
    const reading = kanaToHira(spelling);
    const split =
      learned.splits(text, reading) ??
      dictionary.split(text, reading) ??
      searchSplit(text, reading);
    // Take the parts from the original, which can be in katakana.
    let end = 0;
    return split?.map(([part, { length }]): RubyPair => [
      part,
      spelling.slice(end, (end += length)),
    ]);
  }
  return { learned, dictionary, automaticSplit };
}

/** What to read for each run, and how to divide any reading of its text. */
async function loadReader(runs: RubyRun[]) {
  const texts = new Set(runs.map(({ text }) => text));
  const [{ learned, dictionary, automaticSplit }, switches, known] =
    await Promise.all([
      loadKnowledge(),
      loadFixSwitches(),
      db
        .select()
        .from(FuriganaMappings)
        .where(inArray(FuriganaMappings.text, [...texts])),
    ]);
  return {
    learned,
    dictionary,
    known,
    read: (run: RubyRun) =>
      fixReading(learned.rules, run, (...fix) => switches(...fix).enabled),
    /** A reading that can't be divided stays on the whole word. */
    split(text: string, reading: string): RubyPair[] {
      const row = known.find(
        (word) => word.text === text && word.furigana === reading,
      );
      return (
        (row && savedSplit(row)) ??
        automaticSplit(text, reading) ?? [[text, reading]]
      );
    },
  };
}

/**
 * Correct the engine's readings with what annotated songs agree on, and divide
 * each between its kanji, so that no kanji is left without one.
 */
export async function resolveRuby(runs: RubyRun[]): Promise<RubyPair[][]> {
  if (!runs.length) return [];
  const { read, split, known } = await loadReader(runs);
  const words = runs.map((run) => ({ text: run.text, reading: read(run) }));
  const newWords = findNewWords(words, known);
  if (newWords.length) {
    await db
      .insert(FuriganaMappings)
      .values(newWords)
      // Another request may have added the same word in the meantime.
      .onDuplicateKeyUpdate({ set: { text: sql`${FuriganaMappings.text}` } });
  }
  return words.map(({ text, reading }) => split(text, reading));
}

/** The file with a music file's furigana, whether it exists or not. */
async function savedFuriganaPath(fileId: number): Promise<string | undefined> {
  const [file] = await db
    .select({ path: MusicFiles.path })
    .from(MusicFiles)
    .where(eq(MusicFiles.id, fileId));
  return file?.path ? swapExt(fullPathOf(file.path), "lrcx") : undefined;
}

/**
 * Find the words in some lyrics that get furigana, with the ways to read each:
 * those songs use, then what the engines read, then those in dictionaries.
 * What is saved for the file with these lyrics doesn't count as a use.
 */
export async function findFuriganaWords(
  lyrics: string,
  fileId?: number | null,
): Promise<FuriganaWord[][]> {
  const [lines, ownFile] = await Promise.all([
    findRubyRuns(lyrics.split("\n")),
    fileId ? savedFuriganaPath(fileId) : undefined,
  ]);
  const { learned, dictionary, read, split } = await loadReader(lines.flat());

  function readingsOf(run: RubyRun): FuriganaReading[] {
    const { text, next, secondOpinion } = run;
    const generated = read(run);
    const isDisputed = secondOpinion !== undefined && generated === run.reading;
    const unused = (readings: string[]) =>
      readings.map((reading) => ({ reading, songs: 0, share: 0 }));
    const bySound = ({ reading }: SongReading) => kanaToHira(reading);

    const likely = _.uniqBy(
      [
        ...learned.readings(text, next, ownFile),
        ...unused(_.compact([generated, run.reading, secondOpinion])),
      ],
      bySound,
    );
    return _.uniqBy([...likely, ...unused(dictionary.readings(text))], bySound)
      .slice(0, Math.max(MAX_READINGS, likely.length))
      .map(({ reading, songs, share }) => ({
        segments: withoutPlainRuby(split(text, reading)),
        songs,
        share,
        disputed: isDisputed && kanaToHira(reading) === kanaToHira(generated),
      }));
  }
  return lines.map((runs) =>
    runs.map((run) => ({
      start: run.start,
      end: run.start + run.text.length,
      readings: readingsOf(run),
    })),
  );
}

/** Every word seen so far, with the split that would be used for it. */
export async function listFuriganaWords() {
  const [words, { automaticSplit }] = await Promise.all([
    db.select().from(FuriganaMappings),
    loadKnowledge(),
  ]);
  return words.map((word) => {
    const split =
      savedSplit(word) ?? automaticSplit(word.text, word.furigana) ?? null;
    return {
      ...word,
      segmentedText: split && split.map(([text]) => text).join(),
      segmentedFurigana: split && split.map(([, reading]) => reading).join(),
    };
  });
}

export async function listFuriganaFixes(): Promise<FuriganaFix[]> {
  const [{ fixes }, switches] = await Promise.all([
    learnedFurigana(),
    loadFixSwitches(),
  ]);
  return fixes.map((fix) => ({
    ...fix,
    ...switches(fix.text, fix.engineReading, fix.reading),
  }));
}

export async function setFuriganaFix(
  fix: typeof FuriganaFixes.$inferInsert,
): Promise<void> {
  await db
    .insert(FuriganaFixes)
    // The choice still counts if songs start to spell the reading differently.
    .values({ ...fix, reading: kanaToHira(fix.reading) })
    .onDuplicateKeyUpdate({ set: { enabled: fix.enabled } });
}
