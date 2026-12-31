import { describe, expect, it } from "vitest";
import { findNewWords, savedSplit } from "./savedSplits.js";

const row = (
  text: string,
  furigana: string,
  segmentedText: string | null,
  segmentedFurigana: string | null,
  source: "automatic" | "manual" = "automatic",
) => ({ text, furigana, segmentedText, segmentedFurigana, source });

describe("savedSplit", () => {
  it("uses a split saved by hand, even one the old splitter also made", () => {
    expect(
      savedSplit(row("一人", "ひとり", "一,人", "ひと,り", "manual")),
    ).toEqual([
      ["一", "ひと"],
      ["人", "り"],
    ]);
  });

  // Rows from before `source` existed are all marked automatic.
  it.each([
    row("一人", "ひとり", "一,人", "ひと,り"),
    row("獅子", "しし", "獅,子", "しし,"),
  ])("ignores what the old splitter saved for $text", (saved) => {
    expect(savedSplit(saved)).toBeUndefined();
  });

  it("keeps an older split that someone must have entered", () => {
    expect(savedSplit(row("身体", "からだ", "身体", "からだ"))).toEqual([
      ["身体", "からだ"],
    ]);
  });

  it.each([
    row("宇宙", "そら", null, null),
    row("宇宙", "そら", "宇,宙", "そら", "manual"),
    row("宇宙", "そら", "宇", "そら", "manual"),
    row("宇宙", "そら", "宇,宙", "う,ちゅう", "manual"),
  ])("has no split when the parts don't add up (%#)", (saved) => {
    expect(savedSplit(saved)).toBeUndefined();
  });
});

it("records each new word once, and only words that can be split", () => {
  const words = [
    { text: "青春", reading: "せいしゅん" },
    { text: "空", reading: "そら" },
    { text: "青春", reading: "せいしゅん" },
    { text: "三日月", reading: "みかつき" },
    { text: "長".repeat(129), reading: "なが" },
  ];
  expect(findNewWords(words, [row("三日月", "みかづき", null, null)])).toEqual([
    { text: "青春", furigana: "せいしゅん" },
    { text: "三日月", furigana: "みかつき" },
  ]);
});
