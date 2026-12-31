import { describe, expect, it } from "vitest";
import {
  fixReading,
  learnFurigana,
  parseAnnotations,
  type AnnotatedLine,
} from "./learnedFurigana.js";

/** `空[そら]を見[み]る` → the text and where each reading goes. */
function ruby(line: string): AnnotatedLine {
  let text = "";
  const labels: AnnotatedLine["labels"] = [];
  for (const [, plain, base, reading] of line.matchAll(
    /([^\p{sc=Han}[]*)(?:(\p{sc=Han}+)\[(.+?)\])?/gu,
  )) {
    text += plain;
    if (!base) continue;
    labels.push({
      start: text.length,
      end: text.length + base.length,
      reading,
    });
    text += base;
  }
  return { text, labels };
}

/** An engine that knows the given lines, written in the same notation. */
function engine(...lines: string[]) {
  const known = new Map(
    lines.map(ruby).map(({ text, labels }) => [
      text,
      labels.map(({ start, end, reading }) => ({
        start,
        text: text.slice(start, end),
        reading,
        next: text[end] ?? "\n",
      })),
    ]),
  );
  return (text: string) => known.get(text) ?? [];
}

/** Learn from songs, whose files are named 0, 1, 2… */
const learn = (songs: string[][], ...engineLines: string[]) =>
  learnFurigana(
    new Map(songs.map((lines, i) => [`${i}`, lines.map(ruby)])),
    engine(...engineLines),
  );

describe("fixes learned from annotated songs", () => {
  it("learns a reading that two songs agree on", () => {
    const { fixes } = learn(
      [["夢[ゆめ]を描[えが]いた"], ["描[えが]いた空[そら]"]],
      "夢[ゆめ]を描[か]いた",
      "描[か]いた空[そら]",
    );
    expect(fixes).toEqual([
      {
        text: "描",
        engineReading: "か",
        reading: "えが",
        contexts: [],
        songs: 2,
        totalSongs: 2,
      },
    ]);
  });

  it("does not learn from one song, however often it repeats a reading", () => {
    const { fixes } = learn(
      [["運命[さだめ]の人[ひと]", "運命[さだめ]の日[ひ]"]],
      "運命[うんめい]の人[ひと]",
      "運命[うんめい]の日[ひ]",
    );
    expect(fixes).toEqual([]);
  });

  it("counts covers of a song once", () => {
    const original = ["運命[さだめ]の人[ひと]", "夢[ゆめ]の中[なか]"];
    const cover = ["運命[さだめ]の人[ひと]", "夢[ゆめ]の中[なか]へ"];
    const { fixes } = learn(
      [original, cover],
      "運命[うんめい]の人[ひと]",
      "夢[ゆめ]の中[なか]",
      "夢[ゆめ]の中[なか]へ",
    );
    expect(fixes).toEqual([]);
  });

  it("compares readings by sound, and spells them as most songs do", () => {
    const { fixes } = learn(
      [
        ["1の場面[シーン]と空[ソラ]"],
        ["2の場面[シーン]と空[ソラ]"],
        ["3の場面[しーん]と空[ソラ]"],
      ],
      ...["1", "2", "3"].map((n) => `${n}の場面[ばめん]と空[そら]`),
    );
    expect(fixes).toMatchObject([
      { text: "場面", reading: "シーン", songs: 3, totalSongs: 3 },
    ]);
  });

  it("needs 60% of the songs to agree", () => {
    const lines = ["1", "2", "3", "4", "5"].map((n) => `描[か]く${n}`);
    const songs = (count: number) =>
      lines.map((line, i) => [i < count ? line.replace("か", "えが") : line]);
    expect(learn(songs(2), ...lines).fixes).toEqual([]);
    expect(learn(songs(3), ...lines).fixes).toMatchObject([
      { reading: "えが", songs: 3, totalSongs: 5 },
    ]);
  });

  it("counts a song once in the total, even if it uses two readings", () => {
    const { fixes } = learn(
      [["1を描[えが]く", "2を描[か]く"], ["3を描[えが]く"], ["4を描[えが]く"]],
      ...["1", "2", "3", "4"].map((n) => `${n}を描[か]く`),
    );
    expect(fixes).toMatchObject([{ songs: 3, totalSongs: 3 }]);
  });

  it("limits a fix to the following characters it is true for", () => {
    const { fixes, rules } = learn(
      [
        ["空[そら]へ行[ゆ]く"],
        ["海[うみ]へ行[ゆ]く"],
        ["空[そら]へ行[い]って"],
        ["海[うみ]へ行[い]って"],
      ],
      "空[そら]へ行[い]く",
      "海[うみ]へ行[い]く",
      "空[そら]へ行[い]って",
      "海[うみ]へ行[い]って",
    );
    expect(fixes).toMatchObject([
      { text: "行", reading: "ゆ", contexts: ["く"], songs: 2, totalSongs: 4 },
    ]);
    const read = (next: string) =>
      fixReading(rules, { text: "行", reading: "い", next }, () => true);
    expect(read("く")).toBe("ゆ");
    expect(read("っ")).toBe("い");
  });

  it("keeps the engine's reading where songs confirm it, despite a general fix", () => {
    const { rules } = learn(
      [
        ["1を描[えが]い"],
        ["2を描[えが]い"],
        ["3を描[えが]い"],
        ["4を描[か]け"],
        ["5を描[か]け"],
      ],
      ...["1を描[か]い", "2を描[か]い", "3を描[か]い"],
      ...["4を描[か]け", "5を描[か]け"],
    );
    const read = (next: string) =>
      fixReading(rules, { text: "描", reading: "か", next }, () => true);
    expect(read("い")).toBe("えが");
    expect(read("き")).toBe("えが"); // never seen: the general fix applies
    expect(read("け")).toBe("か");
  });

  it("does not apply a fix that is turned off", () => {
    const { rules } = learn(
      [["夢[ゆめ]を描[えが]いた"], ["描[えが]いた空[そら]"]],
      "夢[ゆめ]を描[か]いた",
      "描[か]いた空[そら]",
    );
    const run = { text: "描", reading: "か", next: "い" };
    expect(fixReading(rules, run, () => false)).toBe("か");
  });

  it("ignores words that the annotations divide differently", () => {
    const { fixes } = learn(
      [["彼女[かのじょ]達[たち]と"], ["彼女[かのじょ]達[たち]は"]],
      // Neither 彼 nor 女達 can be compared with a reading for 彼女.
      "彼[かれ]女達[おんなたち]と",
      "彼[かれ]女達[おんなたち]は",
    );
    expect(fixes).toEqual([]);
  });
});

describe("readings found in annotated songs", () => {
  it("counts the songs for each reading, and spells it as most do", () => {
    const { readings } = learn(
      [
        ["明日[あした]も", "明日[あした]を", "明日[みらい]へ"],
        ["また明日[あした]"],
        ["まだ明日[ミライ]"],
        ["ああ明日[ミライ]"],
      ],
      ...["明日[あす]も", "明日[あす]を", "明日[あす]へ"],
      ...["また明日[あす]", "まだ明日[あす]", "ああ明日[あす]"],
    );
    expect(readings("明日", "の")).toEqual([
      { reading: "ミライ", songs: 3, share: 0.6 },
      { reading: "あした", songs: 2, share: 0.4 },
    ]);
    expect(readings("昨日", "の")).toEqual([]);
  });

  it("goes by songs with the same next character, if there are three", () => {
    const { readings } = learn(
      [
        ["1に行[ゆ]く"],
        ["2に行[ゆ]く"],
        ["3に行[い]く"],
        ["4に行[い]って"],
        ["5に行[い]って"],
      ],
      ...["1", "2", "3"].map((n) => `${n}に行[い]く`),
      ...["4", "5"].map((n) => `${n}に行[い]って`),
    );
    expect(readings("行", "く")).toEqual([
      { reading: "ゆ", songs: 2, share: 2 / 3 },
      { reading: "い", songs: 3, share: 1 / 3 },
    ]);
    // Two songs are too few to go by.
    expect(readings("行", "っ")).toMatchObject([
      { reading: "い", share: 0.6 },
      { reading: "ゆ", share: 0.4 },
    ]);
  });

  it("can leave out a file, but not covers of the same song", () => {
    const { readings } = learn(
      [["また明日[あす]"], ["また明日[あす]"], ["まだ明日[あした]"]],
      "また明日[あす]",
      "まだ明日[あす]",
    );
    const [asu, ashita] = [
      { reading: "あす", songs: 1, share: 0.5 },
      { reading: "あした", songs: 1, share: 0.5 },
    ];
    expect(readings("明日", "\n")).toEqual([asu, ashita]);
    expect(readings("明日", "\n", "0")).toEqual([asu, ashita]);
    expect(readings("明日", "\n", "2")).toEqual([{ ...asu, share: 1 }]);
  });
});

describe("splits learned from annotated songs", () => {
  it("uses the split most songs use", () => {
    const { splits } = learn(
      [
        ["一[ひと]人[り]で泣[な]く"],
        ["一[ひと]人[り]で笑[わら]う"],
        ["一人[ひとり]で歌[うた]う"],
      ],
      "一人[ひとり]で泣[な]く",
      "一人[ひとり]で笑[わら]う",
      "一人[ひとり]で歌[うた]う",
    );
    expect(splits("一人", "ひとり")).toEqual([
      ["一", "ひと"],
      ["人", "り"],
    ]);
    expect(splits("一人", "いちにん")).toBeUndefined();
  });

  it("does not learn from a word with an unannotated kanji", () => {
    const { splits } = learn(
      [["此[ここ]処にいる"], ["此[ここ]処へ来[き]て"]],
      "此処[ここ]にいる",
      "此処[ここ]へ来[き]て",
    );
    expect(splits("此処", "ここ")).toBeUndefined();
  });
});

describe("parseAnnotations", () => {
  it("reads furigana from LRCX as written", () => {
    expect(
      parseAnnotations(
        [
          "[00:01.000]世界の歌",
          "[00:01.000][fu]<ｾ ,0,1><かい,1,2><うた,3,4>",
          "[00:02.000]ララ",
          "[00:03.000]𠮟る声",
          "[00:03.000][fu]<しか,0,2><こえ,3,4>",
        ].join("\n"),
      ),
    ).toEqual([
      {
        text: "世界の歌",
        labels: [
          { start: 0, end: 1, reading: "セ" },
          { start: 1, end: 2, reading: "かい" },
          { start: 3, end: 4, reading: "うた" },
        ],
      },
      {
        text: "𠮟る声",
        labels: [
          { start: 0, end: 2, reading: "しか" },
          { start: 3, end: 4, reading: "こえ" },
        ],
      },
    ]);
  });
});
