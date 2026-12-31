import { builder } from "../builder.js";
import { FuriganaMappingRef } from "./refs.js";
import {
  segmentedTransliteration,
  getLanguage,
} from "../../../utils/transliterate.js";
import { buildAnimationSequence } from "../../../utils/typingSequence.js";
import {
  findFuriganaWords,
  resolveRuby,
  type FuriganaFix,
  type FuriganaReading,
  type FuriganaWord,
} from "../../../utils/furigana/library.js";
import { kanaToHira, hiraToRoma } from "../../../utils/kanaUtils.js";

const LANGUAGE_DESC =
  'Language of the query, choose from "ja", "zh", and "en". Leave blank for auto detection.';

// Pothos type inference degrades under the api's non-strict tsconfig (the
// `notStrict` builder warning). Runtime output is reflected in the committed
// `schema.graphql` (`npm run pothos:emit`), so the localized casts below only
// satisfy tsc.
type Lang = "zh" | "ja" | "en" | undefined;
const asLang = (l?: string | null): Lang => (l ?? undefined) as Lang;

interface FuriganaLabelShape {
  content: string;
  leftIndex: number;
  rightIndex: number;
}

interface AnimatedWordShape {
  convert: boolean;
  sequence: string[];
}

const AnimatedWordRef =
  builder.objectRef<AnimatedWordShape>("AnimatedWord");
AnimatedWordRef.implement({
  description: "Describes the animation sequence for a word.",
  fields: (t) => ({
    convert: t.exposeBoolean("convert", {
      description:
        "True if the word shows a conversion-type of animation. False if it is just typing.",
    }),
    sequence: t.exposeStringList("sequence", {
      description: "Actual sequence to show, one frame at a time.",
    }),
  }),
});

const FuriganaReadingRef =
  builder.objectRef<FuriganaReading>("FuriganaReading");
FuriganaReadingRef.implement({
  description: "A way to read a word.",
  fields: (t) => ({
    segments: t.field({
      type: t.listRef(t.listRef("String")),
      description:
        "Each part of the word with its reading. Parts that need no furigana read as themselves.",
      resolve: ({ segments }) => segments,
    }),
    songs: t.exposeInt("songs", {
      description: "Number of songs that read the word this way.",
    }),
    share: t.exposeFloat("share", {
      description:
        "Share of the songs with this word that read it this way, from 0 to 1. If at least three have the same character after it, only those count.",
    }),
    disputed: t.exposeBoolean("disputed", {
      description:
        "Whether it is what gets generated, although ja-furigana and MeCab disagree and songs don't settle it.",
    }),
  }),
});

const FuriganaWordRef = builder.objectRef<FuriganaWord>("FuriganaWord");
FuriganaWordRef.implement({
  description: "A word in a line of lyrics that gets furigana.",
  fields: (t) => ({
    leftIndex: t.exposeInt("start", {
      description: "Starting UTF-16 code unit in the line (including).",
    }),
    rightIndex: t.exposeInt("end", {
      description: "Ending UTF-16 code unit in the line (excluding).",
    }),
    readings: t.field({
      type: [FuriganaReadingRef],
      description: "Ways to read the word, the most likely first.",
      resolve: ({ readings }) => readings,
    }),
  }),
});

export interface TransliterationResultShape {
  text: string;
  furigana: FuriganaLabelShape[][];
}

export const TransliterationResultRef =
  builder.objectRef<TransliterationResultShape>("TransliterationResult");

TransliterationResultRef.implement({
  description: "Result of a transliteration request.",
  fields: (t) => ({
    text: t.exposeString("text", { description: "Original text." }),
    plain: t.string({
      args: {
        language: t.arg.string({ description: LANGUAGE_DESC, required: false }),
      },
      resolve: async (parent, { language }) =>
        (
          await segmentedTransliteration(parent.text, {
            language: asLang(language),
            type: "plain",
            furigana: parent.furigana,
          })
        )
          .map((v) => v.reduce((prev, curr) => prev + curr[1], ""))
          .join("\n"),
    }),
    plainSegmented: t.field({
      type: t.listRef(t.listRef(t.listRef("String"))),
      args: {
        language: t.arg.string({ description: LANGUAGE_DESC, required: false }),
      },
      resolve: (parent, { language }) =>
        segmentedTransliteration(parent.text, {
          language: asLang(language),
          type: "plain",
          furigana: parent.furigana,
        }),
    }),
    karaoke: t.field({
      type: t.listRef(t.listRef(t.listRef("String"))),
      args: {
        language: t.arg.string({ description: LANGUAGE_DESC, required: false }),
      },
      resolve: (parent, { language }) =>
        segmentedTransliteration(parent.text, {
          language: asLang(language),
          type: "karaoke",
          furigana: parent.furigana,
          resolveRuby,
        }),
    }),
    furiganaWords: t.field({
      type: t.listRef(t.listRef(FuriganaWordRef)),
      authScopes: { admin: true },
      description:
        "Words in each line that get furigana, with the ways to read them.",
      args: {
        fileId: t.arg.int({
          required: false,
          description:
            "Music file that has these lyrics. The furigana saved for it doesn't count as a use.",
        }),
      },
      resolve: ({ text }, { fileId }) => findFuriganaWords(text, fileId),
    }),
    typing: t.field({
      type: t.listRef(t.listRef(t.listRef("String"))),
      args: {
        language: t.arg.string({ description: LANGUAGE_DESC, required: false }),
      },
      resolve: (parent, { language }) =>
        segmentedTransliteration(parent.text, {
          language: asLang(language),
          type: "typing",
          furigana: parent.furigana,
        }),
    }),
    romaji: t.stringList({
      args: {
        language: t.arg.string({ description: LANGUAGE_DESC, required: false }),
      },
      resolve: async (parent, { language }) => {
        const lines = await segmentedTransliteration(parent.text, {
          language: asLang(language),
          type: "romaji",
          furigana: parent.furigana,
        });
        return lines.map((line) =>
          line
            .reduce<string[]>((acc, [base, reading]) => {
              const roma = hiraToRoma(kanaToHira(reading));
              if (
                base === reading &&
                !base.match(/^[\s\p{Script=Hiragana}\p{Script=Katakana}ー]+$/gu)
              ) {
                if (acc.length > 0) {
                  acc[acc.length - 1] += roma;
                } else {
                  acc.push(roma);
                }
              } else {
                acc.push(roma);
              }
              return acc;
            }, [])
            .join(" ")
            .replaceAll(/\s+/gu, " "),
        );
      },
    }),
    typingSequence: t.field({
      type: t.listRef(t.listRef(AnimatedWordRef)),
      args: {
        language: t.arg.string({ description: LANGUAGE_DESC, required: false }),
      },
      resolve: async (parent, { language }) => {
        const lang = asLang(language) ?? getLanguage(parent.text);
        const lines = await segmentedTransliteration(parent.text, {
          language: lang,
          type: "typing",
          furigana: parent.furigana,
        });
        return lines.map((line) => buildAnimationSequence(line, lang));
      },
    }),
  }),
});

FuriganaMappingRef.implement({
  fields: (t) => ({
    furigana: t.exposeString("furigana"),
    segmentedFurigana: t.exposeString("segmentedFurigana", { nullable: true }),
    segmentedText: t.exposeString("segmentedText", { nullable: true }),
    text: t.exposeString("text"),
  }),
});

export const FuriganaFixRef = builder.objectRef<FuriganaFix>("FuriganaFix");
FuriganaFixRef.implement({
  description: "A correction to generated furigana, learned from saved lyrics.",
  fields: (t) => ({
    text: t.exposeString("text"),
    engineReading: t.exposeString("engineReading", {
      description: "The reading it replaces.",
    }),
    reading: t.exposeString("reading"),
    contexts: t.exposeStringList("contexts", {
      description:
        "Characters it must be followed by, with a newline for the end of a line. Empty if it applies anywhere.",
    }),
    songs: t.exposeInt("songs", {
      description: "Number of songs that use this reading.",
    }),
    totalSongs: t.exposeInt("totalSongs", {
      description: "Number of songs where the engine's reading comes up.",
    }),
    listed: t.exposeBoolean("listed", {
      description: "Whether the bundled dictionary has this reading.",
    }),
    enabled: t.exposeBoolean("enabled"),
  }),
});
