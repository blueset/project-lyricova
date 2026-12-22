import MeCab from "mecab-async";
import { afterEach, expect, it, vi } from "vitest";
import { segmentedTransliteration } from "./transliterate.js";

vi.mock("../drizzle/client.js", () => ({ db: {} }));

it("keeps Chinese words together for typing and aligns karaoke readings per character", async () => {
  const text = "荷蘭\n音乐";
  await expect(
    segmentedTransliteration(text, { language: "zh", type: "typing" }),
  ).resolves.toEqual([[["荷蘭", "he'lan"]], [["音乐", "yin'yue"]]]);
  await expect(
    segmentedTransliteration(text, { language: "zh", type: "karaoke" }),
  ).resolves.toEqual([
    [
      ["荷", "hé"],
      ["蘭", "lán"],
    ],
    [
      ["音", "yīn"],
      ["乐", "yuè"],
    ],
  ]);
});

it("preserves Chinese verse boundaries and whitespace next to line breaks", async () => {
  const lines = await segmentedTransliteration(
    "\n你好\r\n\t\n世界\u00a0\n\n再见\r",
    { type: "typing" },
  );
  expect(lines.map((line) => line.map(([text]) => text).join(""))).toEqual([
    "",
    "你好",
    "\t",
    "世界\u00a0",
    "",
    "再见",
    "",
  ]);
});

const typing = { language: "ja", type: "typing" } as const;

function mockWords(...words: [string, string][]) {
  vi.spyOn(MeCab.prototype, "parseSync").mockReturnValueOnce(
    words.map(([text, reading]) => [
      `${text}\u200C${reading}\u200C0\u200C名詞`,
    ]),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

it("keeps a reading when the whole line is a single word", async () => {
  await expect(
    segmentedTransliteration("東京\n宇宙(そら)", typing),
  ).resolves.toEqual([[["東京", "とうきょう"]], [["宇宙", "そら"]]]);
});

it("does not split a reading or insert a soft break inside its base text", async () => {
  // A dictionary can supply one reading for 青い空 even though BudouX
  // suggests a phrase boundary between 青い and 空.
  mockWords(
    ["いま", "イマ"],
    ["青い空", "アオイソラ"],
    ["が", "ガ"],
    ["見える", "ミエル"],
  );
  await expect(
    segmentedTransliteration("いま青い空が見える", typing),
  ).resolves.toEqual([
    [
      ["いま青い空が", "いまあおいそらが"],
      ["見える", "みえる"],
    ],
  ]);
});

it("keeps combining marks and literal text intact while splitting plain phrases", async () => {
  const text = "か\u3099っこう & <test>\u200Bきょうはいいてんきです。";
  mockWords(["か", "カ"], [text.slice(1), "*"]);
  await expect(segmentedTransliteration(text, typing)).resolves.toEqual([
    [
      ["か\u3099っこう & <test>", "か\u3099っこう & <test>"],
      ["きょうは", "きょうは"],
      ["いいてんきです。", "いいてんきです。"],
    ],
  ]);
});

it("honors an authored separator without splitting the surrounding kana", async () => {
  mockWords(["なぞ\u200Bなぞを", "*"], ["解こう", "トコウ"]);
  await expect(
    segmentedTransliteration("なぞ\u200Bなぞを解こう", typing),
  ).resolves.toEqual([
    [
      ["なぞ", "なぞ"],
      ["なぞを", "なぞを"],
      ["解こう", "とこう"],
    ],
  ]);
});

it("skips a suggested break beside a space but honors an explicit one before a reading", async () => {
  mockWords(
    ["これは ", "*"],
    ["東京", "トウキョウ"],
    ["\u200B", "*"],
    ["大学", "ダイガク"],
  );
  await expect(
    segmentedTransliteration("これは 東京\u200B大学", typing),
  ).resolves.toEqual([
    [
      ["これは 東京", "これは とうきょう"],
      ["大学", "だいがく"],
    ],
  ]);
});
