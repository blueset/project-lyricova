import type { FuriganaMappings } from "../../drizzle/schema.js";
import { convertMonoruby } from "../monoruby.js";
import type { RubyPair } from "./rubySplit.js";

type SavedWord = typeof FuriganaMappings.$inferSelect;

/** Size of the text and reading columns, in characters. */
const MAX_LENGTH = 128;

/** The split a person chose for a word, if there is one. */
export function savedSplit({
  text,
  furigana,
  segmentedText,
  segmentedFurigana,
  source,
}: SavedWord): RubyPair[] | undefined {
  if (!segmentedText || !segmentedFurigana) return;
  const texts = segmentedText.split(",");
  const readings = segmentedFurigana.split(",");
  if (
    texts.length !== readings.length ||
    texts.join("") !== text ||
    readings.join("") !== furigana
  ) {
    return;
  }
  if (source === "automatic") {
    // Splits are no longer saved automatically. Before `source` existed they
    // were, so a row that matches the old splitter's result is only a guess.
    const [oldTexts, oldReadings] = convertMonoruby(text, furigana);
    if (
      oldTexts.join() === segmentedText &&
      oldReadings.join() === segmentedFurigana
    ) {
      return;
    }
  }
  return texts.map((part, i) => [part, readings[i]]);
}

/** Words to list in the dashboard, where their split can be reviewed. */
export function findNewWords(
  words: { text: string; reading: string }[],
  known: Pick<SavedWord, "text" | "furigana">[],
): Pick<SavedWord, "text" | "furigana">[] {
  const keyOf = (text: string, furigana: string) => `${text}\t${furigana}`;
  const seen = new Set(known.map((row) => keyOf(row.text, row.furigana)));
  return words.flatMap(({ text, reading: furigana }) => {
    const key = keyOf(text, furigana);
    const { length } = [...text];
    if (length < 2 || length > MAX_LENGTH || furigana.length > MAX_LENGTH) {
      return [];
    }
    if (seen.has(key)) return [];
    seen.add(key);
    return { text, furigana };
  });
}
