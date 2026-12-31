import { pinyin } from "pinyin";
import Segment from "novel-segment";
import MeCab from "mecab-async";
import _ from "lodash";
import pLimit from "p-limit";
import { kanaToHira } from "./kanaUtils.js";
import { combineRuns } from "./furigana/combineRuns.js";
import { readWithJaFurigana } from "./furigana/jaFurigana.js";
import type { RubyRun } from "./furigana/learnedFurigana.js";
import { withoutPlainRuby, type RubyPair } from "./furigana/rubySplit.js";
import { jaModel, Parser } from "budoux";

interface FuriganaLabel {
  content: string;
  leftIndex: number;
  rightIndex: number;
}

/** List of commonly used characters that is only used in Japanese */
const jaOnly =
  /(\p{Script=Hira}|\p{Script=Kana}|[゛゜゠ーｰ���〱〲〳〴〵゛゜゠・ー･ｰ����㍻㍼㍽㍾㍿増楽薬霊塡犠渓著雑祖猟槇祉栄畳福込帰朗鉱獣砕呉響碑捗僧繊粋瀬繁層厳隠変頬剰拠剤斎専琢廃匂巣転黒社舗蔵伝歩鋳餠愼験抜読猪廊郞曽仮駅譲欄酔桟済気斉囲択経乗満穀難錬嘆戻醸虜寛銭様歳毎奨艶帯侮挙逸署器両釈節墨挿従権憎嬢都倹豊戦庁謁卑歓駆観揺徴悪徳壌団暑営娯弾渇恵祝縁枠勤隣対漢謹検卽摂類視発緖壊拡粛掲涙穏総圏拝沢贈圧浄顔仏図陥歴亀壱梅眞煮闘髪円扱塩騒懐覚敏軽峠戸頼荘黙晩諸継蛍遅逓祥練喩応悩姫険齢撃聴覧痩値鉄禍塀続勉臭鶏辺縄悔絵郷捜懲者鬪海児実薫亜渚歯駄渋弐広姉巻剣証塁単顕価禎祐突穂暦払栃訳渉県労麺糸焼勲神舎縦賓髄丼暁桜滝脳稲勧鎭祈売])/u;
/** Test the string if has Han characters */
const isHan = /\p{Script=Han}/u;
/** Text that is read as written, apart from how its sounds are drawn out */
const isKanaOnly = /^[\p{Script=Hira}\p{Script=Kana}ー\p{P}\p{S}\s]*$/u;
/** Japanese text that isn't read as it is written */
const needsReading = (text: string) =>
  (jaOnly.test(text) || isHan.test(text)) && !isKanaOnly.test(text);

interface MecabParsedResult {
  kanji: string;
  reading: string;
  isLineBreak: boolean;
  partOfSpeech: string;
}

const mecab = new MeCab<MecabParsedResult>();
mecab.command =
  'mecab --node-format="%M\u200C%f[7]\u200C%f[0],%f[1],%f[2],%f[3],%f[4],%f[5]\n" --unk-format="%M\u200C%M\u200C%f[0],%f[1],%f[2],%f[3],%f[4],%f[5]\n"';
mecab.parser = function (data): MecabParsedResult {
  const [kanji, reading, partOfSpeech] = data[0].split("\u200C");
  return {
    kanji,
    reading,
    isLineBreak: reading === undefined,
    partOfSpeech,
  };
};

const segment = new Segment();
segment.useDefault();

const budouxJa = new Parser(jaModel);
const graphemeSegmenter = new Intl.Segmenter("ja", { granularity: "grapheme" });

function groupTypingPhrases(words: [string, string][]): [string, string][] {
  const line = words.map(([text]) => text).join("");
  const graphemes = graphemeSegmenter.segment(line);
  // Keep adjacent whitespace attached and reject breaks inside a grapheme.
  const breaks = new Set(
    budouxJa
      .parseBoundaries(line)
      .filter(
        (i) =>
          !/\s/u.test(line.slice(i - 1, i + 1)) &&
          graphemes.containing(i)?.index === i,
      ),
  );

  const result: [string, string][] = [];
  let offset = 0;
  function append(text: string, reading: string) {
    const last = result.at(-1);
    if (!last || breaks.has(offset)) {
      result.push([text, reading]);
    } else {
      last[0] += text;
      last[1] += reading;
    }
    offset += text.length;
  }

  for (const [text, reading] of words) {
    // A reading belongs to its entire word, even if the model suggests
    // a break inside it. Only plain text can be split further.
    if (text.trim() !== reading.trim()) {
      append(text, reading);
      continue;
    }
    for (const char of text) {
      if (char === "\u200B") {
        // An authored zero-width space is a separator, not a keystroke.
        offset++;
        breaks.add(offset);
      } else {
        append(char, char);
      }
    }
  }
  return result;
}

interface TransliterateOptions {
  language?: "zh" | "ja" | "en";
}

export interface SegmentedTransliterationOptions extends TransliterateOptions {
  type?: "typing" | "karaoke" | "plain" | "romaji";
  /**
   * Explicitly define furigana, will not go through machine furigana generation.
   * Only honored in Japanese language mode.
   */
  furigana?: FuriganaLabel[][];
  /**
   * Correct the reading of each run of kanji and divide it between them.
   * Used by `karaoke`; without it, every run keeps the reading it was found
   * with.
   */
  resolveRuby?: (runs: RubyRun[]) => Promise<RubyPair[][]>;
}

/**
 * @author mkpoli
 * @url https://zenn.dev/mkpoli/articles/8269f2f3ce71c9
 */
function furiganaSeparator(
  mixed: string,
  kana: string,
): (string | [string, string])[] {
  const [, pre, post] = mixed.match(/^(\s*).+?(\s*)$/)!;
  kana = `${pre}${kana}${post}`;
  // 正規表現文 /(\p{sc=Hiragana}+)うさ(\p{sc=Hiragana}+)るさ/u のようなものを作る
  // Readings usually leave out punctuation, but then nothing tells where the
  // reading of the kanji before it ends and that of kanji after it starts.
  const pattern = new RegExp(
    kanaToHira(mixed)
      .replace(
        /(?<=\p{sc=Han})([\p{P}\p{S}\s]+)(?=\p{sc=Han})|[\p{P}\p{S}\s]+/gu,
        (marks, isBetweenKanji) =>
          `(?:${_.escapeRegExp(marks)})${isBetweenKanji ? "" : "?"}`,
      )
      .replace(/\p{sc=Han}+/gu, "([\\p{sc=Hiragana}ー]+)"),
    "u",
  );

  // 作った正規表現文で仮名表記をマッチさせて、「お」「き」を取得する
  const groups = kana.match(pattern);
  if (!groups) return [[mixed, kana]];
  const [, ...rest] = groups;

  // 混じり表記の文を漢字部分とそうでない部分を分ける [ '逢', 'うさ', '離', 'るさ' ]
  const sections = mixed.split(/(\p{sc=Han}+)/u).filter(Boolean);

  // 最後に分けた部分に必要な場合だけルビを振る
  return sections.map((section) => {
    if (section.match(/\p{sc=Han}+/u)) {
      const kana = rest.shift() ?? "";
      if (kanaToHira(section) === kana) {
        return section;
      }
      return [section, kana];
    } else {
      return section;
    }
  });
}

/** Plain text, or text with a reading. */
type RubyItem = string | { text: string; reading: string };

/** Separate a word's kanji, each with its reading, from its kana. */
function wordToRuby(kanji: string, reading: string | undefined): RubyItem[] {
  if (!needsReading(kanji)) return [kanji];
  const hira = kanaToHira(reading || kanji);
  if (hira === kanji) return [kanji];
  return furiganaSeparator(kanji, hira).flatMap((part) => {
    if (typeof part === "string") return part;
    const [text, partReading] = part;
    const [, before, word, after] = /^(\s*)(.*?)(\s*)$/su.exec(text)!;
    return [before, { text: word, reading: partReading.trim() }, after];
  });
}

const textOf = (items: RubyItem[]) =>
  items.map((item) => (typeof item === "string" ? item : item.text)).join("");

/** The parts of a line that have a reading. */
function rubyRunsOf(items: RubyItem[]): (RubyRun & { start: number })[] {
  const line = textOf(items);
  let end = 0;
  return items.flatMap((item) => {
    const start = end;
    end += textOf([item]).length;
    if (typeof item === "string") return [];
    const [next = "\n"] = line.slice(end);
    return { start, ...item, next };
  });
}

function splitIntoLines(words: MecabParsedResult[]): MecabParsedResult[][] {
  const lines: MecabParsedResult[][] = [[]];
  for (const word of words) {
    if (word.isLineBreak) {
      lines.push([]);
    } else {
      word.kanji = word.kanji.replace(/\\!/g, "!");
      lines[lines.length - 1].push(word);
    }
  }
  return lines;
}

// Text for MeCab is a command-line argument, which Linux limits to 128 KiB. What
// it returns is limited to 1 MiB, and takes up to 100 bytes for each character.
const MAX_BATCH_LENGTH = 8_000;
/** MeCab splits lines that take more than 8 KiB. */
const MAX_LINE_LENGTH = 2_500;
/** Shared by all requests, so that many don't start more programs. */
const mecabLimit = pLimit(4);

function batchForMecab(lines: string[]): string[][] {
  const batches: string[][] = [];
  let length = Infinity;
  for (const text of lines) {
    const line = text.length > MAX_LINE_LENGTH ? "" : text;
    length += line.length + 1;
    if (length > MAX_BATCH_LENGTH) {
      batches.push([]);
      length = line.length + 1;
    }
    batches.at(-1)!.push(line);
  }
  return batches;
}

/** Lines that MeCab can't take, or does not return as written, are null. */
async function readWithMecab(lines: string[]) {
  // These would end the text early, or change what is returned for it.
  const texts = lines.map((line) => line.replaceAll(/[\0\t\\]/g, " "));
  const batches = await mecabLimit.map(batchForMecab(texts), async (batch) => {
    const words = await new Promise<MecabParsedResult[]>((resolve, reject) =>
      mecab.parseFormat(batch.join("\n"), (error, result) =>
        error ? reject(error) : resolve(result),
      ),
    );
    const parsed = splitIntoLines(words);
    return batch.map((_line, i) =>
      (parsed[i] ?? []).flatMap(({ kanji, reading }) =>
        wordToRuby(kanji, reading),
      ),
    );
  });
  return batches.flat().map((items, i) => {
    // Only some kinds of space at the end of a line are returned.
    const isAsWritten = textOf(items).trimEnd() === texts[i].trimEnd();
    return isAsWritten ? rubyRunsOf(items) : null;
  });
}

/**
 * Find the words with kanji in each line, and how to read them. ja-furigana
 * decides, and MeCab gives a second opinion, or reads what the first can't.
 */
export async function findRubyRuns(
  lines: string[],
): Promise<(RubyRun & { start: number })[][]> {
  const unread = lines.filter(needsReading);
  if (!unread.length) return lines.map(() => []);
  const [mainLines, secondLines] = await Promise.all([
    readWithJaFurigana(unread),
    readWithMecab(unread),
  ]);
  const runs = unread.map((line, i) => {
    const items = mainLines[i]?.flatMap(({ text, reading }) =>
      reading === undefined ? text : wordToRuby(text, reading),
    );
    const main = items && rubyRunsOf(items);
    const second = secondLines[i];
    if (main && second) return combineRuns(line, main, second);
    return main ?? second ?? [];
  });
  const next = runs.values();
  return lines.map((line) => (needsReading(line) ? next.next().value! : []));
}

/**
 * Transliterate text into phonetic readings, segmented into fragments for
 * display as ruby/furigana, typing guides, or karaoke-style highlights.
 *
 * The function auto-detects the language (Japanese, Chinese, or other) unless
 * explicitly specified, then applies language-specific transliteration:
 *
 * **Japanese (`ja`):**
 * 1. If explicit `furigana` labels are provided, groupings are built directly
 *    from them (no machine analysis). In `typing` mode, adjacent plain text is
 *    merged with the following furigana entry; in `karaoke`/`plain` mode each
 *    grouping is returned as-is.
 * 2. Otherwise, inline furigana notation (e.g. `漢字(かんじ)`) is extracted and
 *    replaced with private-use-area tokens, then MeCab parses the text into
 *    morphemes with readings (for `karaoke`, see below). Results vary by `type`:
 *    - `plain` — one `[kanji, reading]` pair per MeCab word.
 *    - `typing` — words are accumulated into pending pairs and then re-segmented
 *      with BudouX for natural phrase boundaries.
 *    - `karaoke` — ja-furigana and MeCab read it together (`findRubyRuns`).
 *      Furigana is separated from kana via regex matching
 *      (`furiganaSeparator`), then corrected and split per kanji by
 *      `resolveRuby`.
 *    - `romaji` — always uses MeCab for word boundaries (even when explicit
 *      furigana is present). Inline furigana notation is stripped (not replaced
 *      with PUA tokens) so MeCab sees real text. Per-word reading is resolved
 *      with fallback priority: explicit furigana → inline furigana → MeCab
 *      reading. If an explicit label overlaps multiple MeCab words, those words
 *      are merged into one segment. Output is hiragana; romaji conversion is
 *      the caller's responsibility.
 *
 * **Chinese (`zh`):**
 * Text is word-segmented with `novel-segment`, then each word is converted to
 * pinyin. `plain`/`romaji` joins pinyin per word, `typing` uses tone-stripped pinyin
 * separated by apostrophes, and `karaoke` produces per-character pinyin with
 * adjacent identical pairs merged.
 *
 * **Other languages:**
 * Lines are returned as identity pairs `[[text, text]]` with no transliteration.
 *
 * @param text Text to transliterate (may contain newlines for multi-line input)
 * @param options Options to adjust language, fragmentation strategy (`type`),
 *   explicit furigana labels, and `resolveRuby`
 * @returns Array (lines) of arrays (segments) of `[original, transliterated]`
 */
export async function segmentedTransliteration(
  text: string,
  options?: SegmentedTransliterationOptions,
): Promise<[string, string][][]> {
  const type = options?.type ?? "plain";
  if (
    options?.language === "ja" ||
    (options?.language == null && jaOnly.test(text))
  ) {
    // transliterate as ja

    const hasFurigana = _.some(
      options?.furigana?.map((v) => v.length > 0) ?? [false],
    );

    if (hasFurigana && type !== "romaji") {
      return text.split("\n").map((base, idx) => {
        // Build groupings from explicit furigana
        const groupings: (string | [string, string])[] = [];
        let ptr = 0;
        const furigana = options?.furigana?.[idx];
        if (!furigana) return [[base, base]];

        furigana.forEach(({ content, leftIndex: start, rightIndex: end }) => {
          if (start > ptr) {
            groupings.push(base.substring(ptr, start));
          }
          groupings.push([base.substring(start, end), content]);
          ptr = end;
        });
        if (ptr < base.length) groupings.push(base.substring(ptr));

        // Join groupings accordingly
        switch (type) {
          case "typing":
            return groupings.reduce<[string, string][]>(
              (prev, curr, idx, arr) => {
                if (
                  // First entry, or
                  prev.length < 1 ||
                  // this is a furigana, and previous one is plain text.
                  (idx > 0 &&
                    typeof curr !== "string" &&
                    typeof arr[idx - 1] === "string")
                ) {
                  // add new entry
                  if (typeof curr === "string") prev.push([curr, curr]);
                  else prev.push(curr);
                } else {
                  // Merge with before
                  const last = prev[prev.length - 1];
                  if (typeof curr === "string") {
                    last[0] = last[0] + curr;
                    last[1] = last[1] + curr;
                  } else {
                    last[0] = last[0] + curr[0];
                    last[1] = last[1] + curr[1];
                  }
                }
                return prev;
              },
              [],
            );
          case "karaoke":
          case "plain":
          default:
            return groupings.map((v) => {
              if (typeof v === "string") return [v, v];
              return v;
            });
        }
      });
    }

    // Convert inline furigana to tokens. Skip if explicit furigana presents.
    const tokenMapping: { [token: string]: [string, string, string] } = {};
    // For "romaji" mode: extract inline furigana as position-mapped records
    // instead of PUA tokens, so MeCab sees clean text with real word boundaries.
    interface InlineFuriganaRecord {
      startInCleaned: number;
      endInCleaned: number;
      kanji: string;
      reading: string;
    }
    const inlineFuriganaRecords: InlineFuriganaRecord[] = [];
    if (!hasFurigana && type === "romaji") {
      // Strip inline furigana notation, keep kanji+okurigana, record positions
      const inlineRegex =
        /(?<!\p{Script=Hani})(\p{Script=Hani}+)[\(（]([\p{Script=Kana}ー]+|[\p{Script=Hira}ー]+)[\)）](\p{Script=Hira}*)/gu;
      let cleaned = "";
      let lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = inlineRegex.exec(text)) !== null) {
        // Append everything before this match
        cleaned += text.substring(lastIndex, match.index);
        const kanji = match[1];
        const reading = match[2];
        const okuri = match[3];
        const startInCleaned = [...cleaned].length;
        cleaned += kanji + okuri;
        const endInCleaned = [...cleaned].length;
        inlineFuriganaRecords.push({
          startInCleaned,
          endInCleaned,
          kanji,
          reading: reading + okuri,
        });
        lastIndex = match.index + match[0].length;
      }
      cleaned += text.substring(lastIndex);
      text = cleaned;
    } else if (!hasFurigana) {
      let nextToken = 0xe000;
      text = text.replace(
        /(?<!\p{Script=Hani})(\p{Script=Hani}+)[\(（]([\p{Script=Kana}ー]+|[\p{Script=Hira}ー]+)[\)）](\p{Script=Hira}*)/gu,
        (match, p1, p2, p3): string => {
          const answer = String.fromCharCode(nextToken);
          tokenMapping[answer] = [p1, p2, p3];
          nextToken++;
          return answer;
        },
      );
    }
    if (type === "karaoke") {
      const textLines = text.split("\n");
      const runs = await findRubyRuns(textLines);
      const resolved = (await options?.resolveRuby?.(runs.flat()))?.values();

      return textLines.map((line, i) => {
        const pairs: RubyPair[] = [];
        let position = 0;
        const addPlain = (end: number) => {
          for (const char of line.slice(position, end)) {
            if (char in tokenMapping) {
              // Expand inline furigana
              const [kanji, kana, okuri] = tokenMapping[char];
              pairs.push([kanji, kana], [okuri, okuri]);
            } else {
              pairs.push([char, char]);
            }
          }
        };
        for (const { start, text: word, reading } of runs[i]) {
          addPlain(start);
          const ruby = resolved?.next().value ?? [[word, reading]];
          pairs.push(...withoutPlainRuby(ruby));
          position = start + word.length;
        }
        addPlain(line.length);

        return pairs.reduce<[string, string][]>((prev, [base, ruby]) => {
          // Join adjacent plain text.
          const last = prev.at(-1);
          if (base !== ruby) {
            prev.push([base, ruby]);
          } else if (last && last[0] === last[1]) {
            last[0] += base;
            last[1] += base;
          } else if (base) {
            prev.push([base, base]);
          }
          return prev;
        }, []);
      });
    }

    const lines = splitIntoLines(mecab.parseSyncFormat(text));

    // Per-line character offset tracking for explicit furigana in romaji mode
    const lineCharOffsets: number[] = [];
    if (type === "romaji") {
      let offset = 0;
      const textLines = text.split("\n");
      for (const line of textLines) {
        lineCharOffsets.push(offset);
        offset += [...line].length + 1; // +1 for \n
      }
    }

    return await Promise.all(
      lines.map(async (words, lineIdx) => {
        const result: [string, string][] = [];
        let pending: [string, string] = ["", ""];

        switch (type) {
          case "romaji": {
            // Build word entries with character positions
            interface WordEntry {
              kanji: string;
              reading: string;
              charStart: number;
              charEnd: number;
            }
            const wordEntries: WordEntry[] = [];
            let charPos = 0;
            // POS prefixes that should be merged with the preceding word
            const mergePOSPrefixes = [
              "助詞,接続助詞",
              "助詞,終助詞",
              "助詞,格助詞,連語",
              "助動詞",
              "動詞,接尾",
              "動詞,非自立",
              "名詞,非自立",
            ];
            for (const x of words) {
              const len = [...x.kanji].length;
              const shouldMerge =
                wordEntries.length > 0 &&
                mergePOSPrefixes.some((prefix) =>
                  x.partOfSpeech?.startsWith(prefix),
                );
              if (shouldMerge) {
                const prev = wordEntries[wordEntries.length - 1];
                prev.kanji += x.kanji;
                prev.reading =
                  prev.reading === "*"
                    ? x.reading
                    : x.reading === "*"
                      ? prev.reading
                      : prev.reading + x.reading;
                prev.charEnd = charPos + len;
              } else {
                wordEntries.push({
                  kanji: x.kanji,
                  reading: x.reading,
                  charStart: charPos,
                  charEnd: charPos + len,
                });
              }
              charPos += len;
            }

            // Merge MeCab words that overlap with explicit furigana labels
            const lineOffset = lineCharOffsets[lineIdx] ?? 0;
            const lineFurigana = hasFurigana
              ? (options?.furigana?.[lineIdx] ?? [])
              : [];

            const mergedEntries: WordEntry[] = [];
            let i = 0;
            while (i < wordEntries.length) {
              const entry = wordEntries[i];
              // Check if any explicit furigana label overlaps this word
              const overlapping = lineFurigana.find(
                (f) =>
                  f.leftIndex < entry.charEnd && f.rightIndex > entry.charStart,
              );
              if (overlapping) {
                // Merge all words that this furigana label overlaps
                let merged = { ...entry };
                let j = i + 1;
                while (
                  j < wordEntries.length &&
                  overlapping.rightIndex > wordEntries[j].charStart
                ) {
                  merged = {
                    kanji: merged.kanji + wordEntries[j].kanji,
                    reading:
                      merged.reading === "*"
                        ? wordEntries[j].reading
                        : wordEntries[j].reading === "*"
                          ? merged.reading
                          : merged.reading + wordEntries[j].reading,
                    charStart: merged.charStart,
                    charEnd: wordEntries[j].charEnd,
                  };
                  j++;
                }
                mergedEntries.push(merged);
                i = j;
              } else {
                mergedEntries.push(entry);
                i++;
              }
            }

            // Resolve furigana for each (possibly merged) word
            for (const entry of mergedEntries) {
              const { kanji, reading, charStart, charEnd } = entry;

              // 1. Explicit furigana: find a label that covers this word range
              const explicitLabel = lineFurigana.find(
                (f) => f.leftIndex <= charStart && f.rightIndex >= charEnd,
              );
              if (explicitLabel) {
                result.push([kanji, explicitLabel.content]);
                continue;
              }

              // 2. Inline furigana: check if inline records cover this word
              // (line-local positions — inline records are global, adjust by lineOffset)
              const globalStart = lineOffset + charStart;
              const globalEnd = lineOffset + charEnd;
              const inlineMatches = inlineFuriganaRecords.filter(
                (r) =>
                  r.startInCleaned >= globalStart &&
                  r.endInCleaned <= globalEnd,
              );
              if (inlineMatches.length > 0) {
                // Reconstruct reading from inline matches covering portions of the word
                let inlineReading = "";
                let pos = globalStart;
                for (const m of inlineMatches) {
                  // Any gap before this inline match uses MeCab reading (approximate)
                  if (m.startInCleaned > pos) {
                    const gapText = [...kanji]
                      .slice(pos - globalStart, m.startInCleaned - globalStart)
                      .join("");
                    inlineReading += kanaToHira(gapText);
                  }
                  inlineReading += m.reading;
                  pos = m.endInCleaned;
                }
                // Any trailing gap
                if (pos < globalEnd) {
                  const gapText = [...kanji].slice(pos - globalStart).join("");
                  inlineReading += kanaToHira(gapText);
                }
                result.push([kanji, inlineReading]);
                continue;
              }

              // 3. MeCab fallback
              if (jaOnly.test(kanji) || isHan.test(kanji)) {
                const leadingSpaces = /^\s+/.exec(kanji);
                let mecabReading = reading;
                if (leadingSpaces && !/^\s+/.exec(mecabReading)) {
                  mecabReading = leadingSpaces[0] + mecabReading;
                }
                result.push([
                  kanji,
                  kanaToHira(mecabReading === "*" ? kanji : mecabReading),
                ]);
              } else {
                result.push([kanji, kanji]);
              }
            }
            return result;
          }
          case "typing":
            if (words.length < 1) return [];
            words.forEach((x) => {
              if (/[\uE000-\uF8FF]/.test(x.kanji)) {
                // Expand inline furigana
                if (pending[0] !== "" && pending[1] !== "") {
                  result.push(pending);
                  pending = ["", ""];
                }
                [...x.kanji].forEach((v) => {
                  if (v in tokenMapping) {
                    const [kanji, kana, okuri] = tokenMapping[v];
                    result.push([kanji, kana]);
                    result.push([okuri, okuri]);
                  } else {
                    console.error(
                      `key ${v.charCodeAt(
                        0,
                      )} is not found in the mapping list.`,
                    );
                  }
                });
              } else {
                if (pending[0] !== "" && pending[1] !== "") {
                  result.push(pending);
                  pending = ["", ""];
                }
                pending[0] += x.kanji;
                pending[1] += kanaToHira(
                  x.reading === "*" ? x.kanji : x.reading,
                );
              }
            });

            if (pending[0] !== "" || pending[1] !== "") {
              result.push(pending);
            }
            return groupTypingPhrases(result);
          case "plain":
          default:
            return words.map((x) => {
              if (/[\uE000-\uF8FF]/g.test(x.kanji)) {
                // Expand inline furigana
                return [...x.kanji]
                  .map((v) => {
                    if (v in tokenMapping) {
                      const [kanji, kana, okuri] = tokenMapping[v];
                      return [`${kanji}${okuri}`, `${kana}${okuri}`];
                    } else {
                      console.error(
                        `key ${v.charCodeAt(0)} is not found in the mapping.`,
                      );
                      return ["", ""];
                    }
                  })
                  .reduce<[string, string]>(
                    (prev, curr) => {
                      prev[0] += curr[0];
                      prev[1] += curr[1];
                      return prev;
                    },
                    ["", ""],
                  );
              } else if (jaOnly.test(x.kanji) || isHan.test(x.kanji)) {
                // Solve problem where output maybe like [" 初音ミク", "はつねみく"]
                const leadingSpaces = /^\s+/.exec(x.kanji);
                if (leadingSpaces && !/^\s+/.exec(x.reading)) {
                  x.reading = leadingSpaces[0] + x.reading;
                }
                return [x.kanji, kanaToHira(x.reading || x.kanji)];
              }
              return [x.kanji, x.kanji];
            });
        }
      }),
    );
  } else if (
    options?.language === "zh" ||
    (options?.language == null && isHan.test(text))
  ) {
    // The tokenizer can group a tab or nonbreaking space with a newline.
    // Keep verse boundaries independent of how it groups whitespace.
    return text.split(/\r\n?|\n/).map((line) => {
      const words = segment.doSegment(line, { simple: true });
      switch (type) {
        case "karaoke":
          return words
            .map<[string, string][]>((word) => {
              const py = pinyin(word, { segment: true, heteronym: true }).map(
                (x) => x[0],
              );
              const chars = [...word];
              if (py.length === chars.length) {
                return _.zip(chars, py) as [string, string][];
              }
              return [[word, py.join(" ")]];
            })
            .reduce((prev, curr) => prev.concat(curr), [])
            .reduce<[string, string][]>((prev, curr) => {
              if (
                curr[0] !== curr[1] ||
                prev.length < 1 ||
                prev[prev.length - 1][0] !== prev[prev.length - 1][1]
              ) {
                prev.push(curr);
              } else {
                prev[prev.length - 1][0] += curr[0];
                prev[prev.length - 1][1] += curr[1];
              }
              return prev;
            }, []);
        case "typing":
          return words.map((word) => [
            word,
            pinyin(word, {
              segment: true,
              heteronym: true,
              style: pinyin.STYLE_NORMAL,
            })
              .map((x) => x[0])
              .join("'"),
          ]);
        case "romaji":
        case "plain":
        default:
          return words.map((word) => [
            word,
            pinyin(word, { segment: true, heteronym: true })
              .map((x) => x[0])
              .join(""),
          ]);
      }
    });
  } else {
    // No asian text found
    return text.split("\n").map((v) => [[v, v]]);
  }
}

export function getLanguage(text: string): "ja" | "zh" | "en" {
  if (jaOnly.test(text)) return "ja";
  if (isHan.test(text)) return "zh";
  return "en";
}

export async function transliterate(
  text: string,
  options?: TransliterateOptions,
): Promise<string> {
  const language = options?.language ?? getLanguage(text);
  if (language === "ja") {
    // transliterate as ja
    return (
      await segmentedTransliteration(text, { type: "plain", language: "ja" })
    )
      .map((line) => line.map((v) => v[1]).join(""))
      .join("\n");
  } else if (language === "zh") {
    // transliterate as zh
    return (
      await segmentedTransliteration(text, { type: "plain", language: "zh" })
    )
      .map((line) => line.map((v) => v[1]).join(" "))
      .join("\n");
  } else {
    // No asian text found
    return text;
  }
}
