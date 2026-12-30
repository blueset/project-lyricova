import { beforeAll, describe, expect, it } from "vitest";
import {
  loadRubyDictionary,
  searchSplit,
  type RubyDictionary,
} from "./rubySplit.js";

describe("searchSplit", () => {
  it.each([
    // 獅 and 子 are both し. Taking しし for 獅 leaves nothing for 子.
    ["獅子", "しし", ["し", "し"]],
    // 示 also reads じ, but only after 表 stops claiming more than ひょう.
    ["表示面", "ひょうじめん", ["ひょう", "じ", "めん"]],
    ["青空", "あおぞら", ["あお", "ぞら"]],
    ["一本", "いっぽん", ["いっ", "ぽん"]],
    ["人々", "ひとびと", ["ひと", "びと"]],
    ["日々", "ひび", ["ひ", "び"]],
    // 風 also reads ふ, and 馬 also うま. The first takes as much as it can.
    ["風馬", "ふうま", ["ふう", "ま"]],
    ["台風1号", "たいふういちごう", ["たい", "ふう", "いち", "ごう"]],
  ])("splits %s (%s) per kanji", (text, reading, parts) => {
    expect(searchSplit(text, reading)).toEqual(
      [...text].map((char, i) => [char, parts[i]]),
    );
  });

  it("gives a number or Latin letters what the rest leaves over", () => {
    expect(searchSplit("10周年", "じゅうしゅうねん")).toEqual([
      ["10", "じゅう"],
      ["周", "しゅう"],
      ["年", "ねん"],
    ]);
    expect(searchSplit("1本", "いっぽん")).toEqual([
      ["1", "いっ"],
      ["本", "ぽん"],
    ]);
    expect(searchSplit("P名", "ぴーめい")).toEqual([
      ["P", "ぴー"],
      ["名", "めい"],
    ]);
    expect(searchSplit("東京2020", "とうきょうにせんにじゅう")).toEqual([
      ["東", "とう"],
      ["京", "きょう"],
      ["2020", "にせんにじゅう"],
    ]);
  });

  it("keeps kana as written and lets punctuation stay silent", () => {
    expect(searchSplit("抱きしめて!", "だきしめて")).toEqual([
      ["抱", "だ"],
      ["き", "き"],
      ["し", "し"],
      ["め", "め"],
      ["て", "て"],
      ["!", ""],
    ]);
  });

  it.each([
    ["此処", "ここ"], // a kanji would be left without a reading
    ["10代", "じゅう"],
    ["宇宙", "そら"],
  ])("gives up on %s (%s) instead of guessing", (text, reading) => {
    expect(searchSplit(text, reading)).toBeUndefined();
  });

  it("takes little time, however much text it gets", () => {
    const numbers = "1,2,3,4,5,6,7,8,9,1,2,3,4,5,6,7";
    const reading = "あ".repeat(3000);
    const pairs = searchSplit(numbers, reading)!;
    expect(pairs.map(([text]) => text).join("")).toBe(numbers);
    expect(pairs.map(([, part]) => part).join("")).toBe(reading);

    // No word is this long.
    expect(
      searchSplit("南9線駅".repeat(500), "みなみきゅうせんえき".repeat(500)),
    ).toBeUndefined();
  });
});

describe("the JMdict readings", () => {
  let dictionary: RubyDictionary;
  beforeAll(async () => {
    dictionary = await loadRubyDictionary();
  });

  it("keeps a reading that belongs to the whole word in one piece", () => {
    expect(dictionary.split("身体", "からだ")).toEqual([["身体", "からだ"]]);
    expect(dictionary.split("一昨日", "おととい")).toEqual([
      ["一昨日", "おととい"],
    ]);
  });

  it("splits words whose parts have readings of their own", () => {
    expect(dictionary.split("大丈夫", "だいじょうぶ")).toEqual([
      ["大", "だい"],
      ["丈", "じょう"],
      ["夫", "ぶ"],
    ]);
    // 行方 is read as a unit inside a longer word.
    expect(dictionary.split("行方不明", "ゆくえふめい")).toEqual([
      ["行方", "ゆくえ"],
      ["不", "ふ"],
      ["明", "めい"],
    ]);
  });

  it("does not know a split for a reading it does not list", () => {
    expect(dictionary.split("宇宙", "そら")).toBeUndefined();
  });

  it("lists every reading of a word, with those of JMdict first", () => {
    expect(dictionary.readings("明日")).toEqual([
      "あした",
      "あす",
      "みょうにち",
    ]);
    // KANJIDIC2 adds the last one.
    expect(dictionary.readings("描")).toEqual(["か", "えが", "びょう"]);
    expect(dictionary.readings("明後日の")).toEqual([]);
  });

  it.each([
    ["明日", "あす", true],
    ["永久", "とわ", true],
    ["描", "えが", true],
    ["良", "い", true],
    ["表情", "かお", false],
    ["主人公", "ひろいん", false],
    ["運命", "さだめ", false],
    ["空", "ひかり", false],
  ])("lists %s as %s: %s", (text, reading, listed) => {
    expect(dictionary.lists(text, reading)).toBe(listed);
  });
});
