import { builder } from "../builder.js";
import {
  FuriganaFixRef,
  TransliterationResultRef,
} from "../types/Transliteration.js";
import { FuriganaMappingRef } from "../types/refs.js";
import { db } from "../../../drizzle/client.js";
import { FuriganaMappings } from "../../../drizzle/schema.js";
import {
  listFuriganaFixes,
  listFuriganaWords,
  setFuriganaFix,
} from "../../../utils/furigana/library.js";

const FuriganaLabelInput = builder.inputType("FuriganaLabel", {
  description: "Furigana/romaji to words in a lyrics line.",
  fields: (t) => ({
    content: t.string({ description: "Furigana/romaji content" }),
    leftIndex: t.int({
      description:
        "Starting character per Extended Grapheme Cluster (including)",
    }),
    rightIndex: t.int({
      description: "Ending character per Extended Grapheme Cluster (excluding)",
    }),
  }),
});

const FuriganaMappingInputRef = builder.inputType("FuriganaMappingInput", {
  fields: (t) => ({
    text: t.string(),
    furigana: t.string(),
    segmentedText: t.string({ required: false }),
    segmentedFurigana: t.string({ required: false }),
  }),
});

builder.queryField("transliterate", (t) =>
  t.field({
    type: TransliterationResultRef,
    args: {
      text: t.arg.string(),
      furigana: t.arg({
        type: t.arg.listRef(t.arg.listRef(FuriganaLabelInput)),
        defaultValue: [],
      }),
    },
    resolve: (_root, { text, furigana }) => ({
      text,
      furigana: (furigana ?? []) as {
        content: string;
        leftIndex: number;
        rightIndex: number;
      }[][],
    }),
  }),
);

builder.queryField("furiganaMappings", (t) =>
  t.field({
    type: [FuriganaMappingRef],
    authScopes: { admin: true },
    description:
      "Words in generated furigana, with how their readings are divided.",
    resolve: () => listFuriganaWords(),
  }),
);

builder.queryField("furiganaFixes", (t) =>
  t.field({
    type: [FuriganaFixRef],
    authScopes: { admin: true },
    description: "Corrections to generated furigana learned from saved lyrics.",
    resolve: () => listFuriganaFixes(),
  }),
);

builder.mutationField("setFuriganaFix", (t) =>
  t.boolean({
    authScopes: { admin: true },
    description: "Turn a learned furigana correction on or off.",
    args: {
      text: t.arg.string(),
      engineReading: t.arg.string(),
      reading: t.arg.string(),
      enabled: t.arg.boolean(),
    },
    resolve: async (_root, fix) => {
      await setFuriganaFix(fix);
      return true;
    },
  }),
);

builder.mutationField("updateFuriganaMappings", (t) =>
  t.boolean({
    authScopes: { admin: true },
    args: { mappings: t.arg({ type: [FuriganaMappingInputRef] }) },
    resolve: async (_root, { mappings }) => {
      let errors = "";
      for (const mapping of mappings) {
        if (!mapping.text) {
          errors += `${mapping.text}, ${mapping.furigana}: Text is required.\n`;
        }
        if (!mapping.furigana) {
          errors += `${mapping.text}, ${mapping.furigana}: Furigana is required.\n`;
        }
        if (
          (mapping.segmentedText && !mapping.segmentedFurigana) ||
          (!mapping.segmentedText && mapping.segmentedFurigana)
        ) {
          errors += `${mapping.text}, ${mapping.furigana}: Both segmentedText and segmentedFurigana are required.\n`;
        }
        if (
          mapping.segmentedText?.split(",").length !==
          mapping.segmentedFurigana?.split(",").length
        ) {
          errors += `${mapping.text}, ${mapping.furigana}: segmentedText and segmentedFurigana must have the same number of segments.\n`;
        }
      }
      if (errors) {
        throw new Error(errors);
      }
      for (const { text, furigana, ...split } of mappings) {
        const segmentedText = split.segmentedText ?? null;
        const saved = {
          segmentedText,
          segmentedFurigana: split.segmentedFurigana ?? null,
          source: segmentedText ? ("manual" as const) : ("automatic" as const),
        };
        await db
          .insert(FuriganaMappings)
          .values({ text, furigana, ...saved })
          .onDuplicateKeyUpdate({ set: saved });
      }
      return true;
    },
  }),
);
