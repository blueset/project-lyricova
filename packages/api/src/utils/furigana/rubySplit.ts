import kanjidic from "../kanjidic2.mod.min.json" with { type: "json" };
import { kanaToHira } from "../kanaUtils.js";

// jmdictFurigana.json is derived from JmdictFurigana, which aligns JMdict:
// https://github.com/Doublevil/JmdictFurigana
// https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project
// Licensed CC BY-SA 4.0. Rebuild it with scripts/build-jmdict-furigana.mjs.

export type RubyPair = [text: string, reading: string];

const kanjiReadings: Record<string, string[]> = kanjidic;

/** Far more than any real word has. Dividing longer text would take long. */
export const MAX_WORD_LENGTH = 32;

const toMap = (from: string, to: string) =>
  new Map([...from].map((char, i) => [char, to[i]]));
const voiced = toMap(
  "かきくけこさしすせそたちつてとはひふへほ",
  "がぎぐげござじずぜぞだぢづでどばびぶべぼ",
);
const halfVoiced = toMap("はひふへほ", "ぱぴぷぺぽ");
const mergedVoiced = toMap("ちつ", "じず");

/** A character, or a number or Latin letters that are read as one. */
const unitPattern = /[\p{Nd}\p{sc=Latn}]+|./gsu;
const isNumberOrLatin = (unit: string) => /^[\p{Nd}\p{sc=Latn}]/u.test(unit);

/**
 * Readings a unit can have inside a word, with a cost for each change from its
 * dictionary form. Dictionary readings of kanji are free.
 */
function* readingsOf(
  unit: string,
  rest: string,
  previous?: RubyPair,
): Generator<[reading: string, cost: number]> {
  if (isNumberOrLatin(unit)) {
    // No dictionary covers these, so they take what the others leave.
    for (let end = 1; end <= rest.length; end++) yield [rest.slice(0, end), 0];
    return;
  }
  if (/[\p{sc=Hira}\p{sc=Kana}ー]/u.test(unit)) {
    yield [kanaToHira(unit), 0];
    return;
  }
  if (/[\p{P}\p{S}\s]/u.test(unit)) {
    yield ["", 0];
    return;
  }

  const readings =
    unit === "々" ? previous?.slice(1) : kanjiReadings[unit]?.map(kanaToHira);
  for (const reading of readings ?? []) {
    yield [reading, 0];
    if (reading.length > 1 && /[つくちき]$/.test(reading)) {
      yield [reading.slice(0, -1) + "っ", 0.3];
    }
    if (previous) {
      const tail = reading.slice(1);
      for (const [sounds, cost] of [
        [voiced, 0.2],
        [mergedVoiced, 0.3],
        [halfVoiced, 0.3],
      ] as const) {
        const sound = sounds.get(reading[0]);
        if (sound) yield [sound + tail, cost];
      }
    }
    // Compounds can drop the kana a verb is usually written with: 受(け)付.
    for (let length = reading.length - 1; length > 0; length--) {
      if (reading.length > 2) {
        yield [reading.slice(0, length), 1.2 + 0.1 * (reading.length - length)];
      }
    }
  }
}

/** How a unit is read, following the cheapest way to read those before it. */
interface Step {
  cost: number;
  pair?: RubyPair;
  previous?: Step;
}

/**
 * Divide a reading between a word's kanji, numbers and letters using KANJIDIC2,
 * trying every combination and preferring the most regular one. Returns
 * undefined when some kanji would be left without a reading.
 */
export function searchSplit(
  text: string,
  reading: string,
): RubyPair[] | undefined {
  if (text.length > MAX_WORD_LENGTH) return;
  // The cheapest way found so far to use up each length of the reading.
  let reached = new Map<number, Step>([[0, { cost: 0 }]]);
  for (const unit of text.match(unitPattern) ?? []) {
    const next: typeof reached = new Map();
    const starts: [used: number, step: Step][] = [];
    for (const [used, step] of reached) {
      if (isNumberOrLatin(unit)) {
        // It can take any length, so a later start only helps if it costs less.
        const isCovered = starts.some(
          ([start, { cost }]) => start <= used && cost <= step.cost,
        );
        if (isCovered) continue;
        starts.push([used, step]);
      }
      const rest = reading.slice(used);
      for (const [part, change] of readingsOf(unit, rest, step.pair)) {
        if (!rest.startsWith(part)) continue;
        const end = used + part.length;
        const cost = step.cost + change;
        if (cost < (next.get(end)?.cost ?? Infinity)) {
          next.set(end, { cost, pair: [unit, part], previous: step });
        }
      }
    }
    reached = next;
  }

  let last = reached.get(reading.length);
  if (!last) return;
  const pairs: RubyPair[] = [];
  for (; last?.pair; last = last.previous) pairs.unshift(last.pair);
  return pairs;
}

/** Kana and silent punctuation are read as they are written. */
export const withoutPlainRuby = (pairs: RubyPair[]) =>
  pairs.map(([text, reading]): RubyPair =>
    !reading || kanaToHira(text) === reading ? [text, text] : [text, reading],
  );

export interface RubyDictionary {
  /** The readings of exactly this text, in hiragana. */
  readings(text: string): string[];
  /** How JMdict divides this reading. A single pair means "keep it whole". */
  split(text: string, reading: string): RubyPair[] | undefined;
  /** Whether this is one of the readings of exactly this text. */
  lists(text: string, reading: string): boolean;
}

function decode(text: string, encoded: string): RubyPair[] {
  const chars = [...text];
  return encoded.split(".").map((part) => {
    const reading = part.replace(/^\d+/, "");
    const length = parseInt(part) || 1;
    return [chars.splice(0, length).join(""), reading];
  });
}

let dictionary: Promise<RubyDictionary> | undefined;

/** Loaded on first use, so that starting the API doesn't wait for it. */
export function loadRubyDictionary(): Promise<RubyDictionary> {
  dictionary ??= import("./jmdictFurigana.json", {
    with: { type: "json" },
  }).then(({ default: lines }) => {
    const entries = new Map(
      lines.map((line) => {
        const end = line.indexOf(" ");
        return [line.slice(0, end), line.slice(end + 1)];
      }),
    );
    const optionsFor = (text: string) => entries.get(text)?.split(" ") ?? [];
    const joined = (option: string) => option.replace(/[\d.]/g, "");
    const readings = (text: string) => [
      ...new Set([
        ...optionsFor(text).map(joined),
        ...(kanjiReadings[text] ?? []).map(kanaToHira),
      ]),
    ];
    return {
      readings,
      split(text, reading) {
        const option = optionsFor(text).find((o) => joined(o) === reading);
        return option === undefined ? undefined : decode(text, option);
      },
      lists: (text, reading) => readings(text).includes(reading),
    };
  });
  return dictionary;
}
