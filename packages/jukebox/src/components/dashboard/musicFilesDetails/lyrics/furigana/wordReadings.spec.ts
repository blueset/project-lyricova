import { describe, expect, it } from "vitest";
import type { ComparedPart } from "./romajiMatching";
import {
  findDoubts,
  readingChoices,
  settleDisputes,
  splitUnread,
  wordAround,
  type FuriganaLine,
} from "./wordReadings";

type Label = FuriganaLine["labels"][number];
type Word = FuriganaLine["words"][number];

it("uses exact kana before an approximate long vowel match", () => {
  const word: Word = {
    leftIndex: 0,
    rightIndex: 2,
    readings: ["せろん", "せいろん"].map((r) => ({
      segments: [["世論", r]],
      disputed: true,
      songs: 0,
      share: 0,
    })),
  };
  expect(settleDisputes([[["世論", "よろん"]]], [[word]], "seiron")).toEqual([
    [["世論", "せいろん"]],
  ]);
});

const label = (content: string, ...range: [number, number]): Label => ({
  content,
  range,
});

/** 明日 at the start of a line: three quarters of your songs read あした. */
const tomorrow: Word = {
  leftIndex: 0,
  rightIndex: 2,
  readings: [
    { segments: [["明日", "あした"]], songs: 41, share: 0.75, disputed: false },
    { segments: [["明日", "アス"]], songs: 14, share: 0.25, disputed: false },
    {
      segments: [
        ["明", "みょう"],
        ["日", "にち"],
      ],
      songs: 0,
      share: 0,
      disputed: false,
    },
  ],
};
/** 青空 at the start of a line, always read あおぞら. */
const blueSky: Word = {
  leftIndex: 0,
  rightIndex: 2,
  readings: [
    {
      segments: [
        ["青", "あお"],
        ["空", "ぞら"],
      ],
      songs: 5,
      share: 1,
      disputed: false,
    },
  ],
};

/** 明日は, read as given, with what is known about it. */
const readTomorrow = (
  reading: string,
  comparison: ComparedPart[] = [],
  words = [tomorrow],
): FuriganaLine => ({
  content: "明日は",
  labels: [label(reading, 0, 2)],
  words,
  comparison,
});
const agree = (reading: string): ComparedPart[] => [
  { range: [0, 2], reading },
  { range: [2, 3], reading: "は" },
];
const differ = (reading: string, instead: string): ComparedPart[] => [
  { range: [0, 2], reading, instead },
  { range: [2, 3], reading: "は" },
];

describe("findDoubts", () => {
  const doubts = (line: FuriganaLine) => Object.fromEntries(findDoubts(line));

  it("trusts the romaji, whatever your songs say", () => {
    expect(doubts(readTomorrow("あした", differ("あした", "あす")))).toEqual({
      0: { isStrong: true, reason: "VocaDB has あす" },
    });
    expect(doubts(readTomorrow("あした", differ("あした", "")))).toEqual({
      0: { isStrong: true, reason: "VocaDB leaves this out" },
    });
    expect(doubts(readTomorrow("ひかり", agree("ひかり")))).toEqual({});
  });

  it("goes by your songs where there is no romaji", () => {
    expect(doubts(readTomorrow("あした"))).toEqual({
      0: {
        isStrong: false,
        reason: "75% of your other songs read it this way here",
      },
    });
    expect(doubts(readTomorrow("あす"))).toEqual({
      0: {
        isStrong: false,
        reason: "25% of your other songs read it this way here",
      },
    });
    for (const unused of ["みょうにち", "ひかり"]) {
      expect(doubts(readTomorrow(unused))).toEqual({
        0: {
          isStrong: true,
          reason: "None of your other songs read it this way here",
        },
      });
    }
  });

  it("has no doubts if most of your songs agree, or none have the word", () => {
    const [ashita, asu] = tomorrow.readings;
    const agreed = [{ ...ashita, share: 0.8 }, asu];
    const unused = tomorrow.readings.map((r) => ({ ...r, songs: 0, share: 0 }));
    for (const readings of [agreed, unused]) {
      const words = [{ ...tomorrow, readings }];
      expect(doubts(readTomorrow("あした", [], words))).toEqual({});
    }
    expect(doubts(readTomorrow("あした", [], []))).toEqual({});
  });

  describe("about a reading that the engines disagree on", () => {
    /** 明日 read あした, by some of your songs or by none of them. */
    const disputed = (songs: number, share: number) => {
      const [ashita, asu] = tomorrow.readings;
      const readings = [
        { ...ashita, songs, share, disputed: true },
        { ...asu, songs: share < 1 ? 5 : 0, share: 1 - share },
      ];
      return doubts(readTomorrow("あした", [], [{ ...tomorrow, readings }]));
    };

    it("is stronger if your songs don't agree either", () => {
      const reason = "MeCab disagrees with ja-furigana";
      expect(disputed(9, 0.9)).toEqual({ 0: { isStrong: false, reason } });
      expect(disputed(5, 0.5)).toEqual({
        0: {
          isStrong: true,
          reason: `${reason}, and 50% of your other songs read it this way here`,
        },
      });
      const unused = tomorrow.readings.map((reading, i) => ({
        ...reading,
        songs: 0,
        share: 0,
        disputed: i === 0,
      }));
      const words = [{ ...tomorrow, readings: unused }];
      expect(doubts(readTomorrow("あした", [], words))).toEqual({
        0: { isStrong: true, reason },
      });
      // It is settled once another reading is chosen.
      expect(doubts(readTomorrow("あす", [], words))).toEqual({});
    });

    it("goes away if all of at least three songs agree", () => {
      expect(disputed(3, 1)).toEqual({});
      expect(disputed(2, 1)).toMatchObject({ 0: { isStrong: false } });
    });

    it("goes away if the romaji agrees", () => {
      const readings = [{ ...tomorrow.readings[0], disputed: true }];
      const words = [{ ...tomorrow, readings }];
      expect(doubts(readTomorrow("あした", agree("あした"), words))).toEqual(
        {},
      );
    });
  });

  it("judges a word by all of its furigana", () => {
    const sky = (...labels: Label[]) =>
      doubts({ content: "青空と", labels, words: [blueSky], comparison: [] });
    const none = { isStrong: true, reason: expect.stringMatching(/^None/) };

    expect(sky(label("あお", 0, 1), label("ぞら", 1, 2))).toEqual({});
    expect(sky(label("あおぞら", 0, 2))).toEqual({});
    expect(sky(label("あお", 0, 1), label("そら", 1, 2))).toEqual({
      0: none,
      1: none,
    });
    // Neither is a reading of just this word.
    expect(sky(label("そらと", 0, 3))).toEqual({});
    expect(sky(label("あお", 0, 1))).toEqual({});
  });
});

describe("splitUnread", () => {
  it("separates words without furigana from each other and from kana", () => {
    const line = {
      content: "ああ明日青空色が",
      labels: [],
      words: [
        { ...tomorrow, leftIndex: 2, rightIndex: 4 },
        { ...blueSky, leftIndex: 4, rightIndex: 6 },
      ],
      comparison: [],
    };
    expect(splitUnread(line, [0, 8])).toEqual([
      { text: "ああ", range: [0, 2], isKanji: false },
      { text: "明日", range: [2, 4], isKanji: true },
      { text: "青空", range: [4, 6], isKanji: true },
      { text: "色", range: [6, 7], isKanji: true },
      { text: "が", range: [7, 8], isKanji: false },
    ]);
    // A part between furigana.
    expect(splitUnread(line, [4, 6])).toEqual([
      { text: "青空", range: [4, 6], isKanji: true },
    ]);
  });
});

describe("wordAround", () => {
  it("finds the word that furigana is part of", () => {
    const line = {
      content: "青空と",
      labels: [label("あお", 0, 1), label("ぞら", 1, 2)],
      words: [blueSky],
      comparison: [],
    };
    expect(wordAround(line, [1, 2])).toEqual([0, 2]);
    expect(wordAround({ ...line, words: [] }, [1, 2])).toEqual([1, 2]);
  });

  it("leaves furigana whole that covers more than the word", () => {
    const line = {
      content: "青空色",
      labels: [label("あお", 0, 1), label("そらいろ", 1, 3)],
      words: [blueSky],
      comparison: [],
    };
    expect(wordAround(line, [0, 1])).toEqual([0, 1]);
    expect(wordAround(line, [1, 3])).toEqual([1, 3]);
  });
});

describe("readingChoices", () => {
  const choices = (line: FuriganaLine) =>
    readingChoices(line, [0, 2]).map(
      ({ reading, songs, isCurrent, isFromRomaji }) =>
        [
          reading,
          songs && `${songs} songs`,
          isCurrent && "current",
          isFromRomaji && "romaji",
        ]
          .filter(Boolean)
          .join(", "),
    );

  it("offers what the API found, and tells which is used now", () => {
    expect(choices(readTomorrow("あす"))).toEqual([
      "あした, 41 songs",
      "アス, 14 songs, current",
      "みょうにち",
    ]);
    expect(choices({ ...readTomorrow("あす"), labels: [] })).toEqual([
      "あした, 41 songs",
      "アス, 14 songs",
      "みょうにち",
    ]);
  });

  it("puts what the romaji says first", () => {
    expect(choices(readTomorrow("あした", differ("あした", "あす")))).toEqual([
      "アス, 14 songs, romaji",
      "あした, 41 songs, current",
      "みょうにち",
    ]);
    // Romaji can leave out long vowels.
    expect(
      choices(readTomorrow("あした", differ("あした", "みょにち"))).at(0),
    ).toBe("みょうにち, romaji");
    expect(choices(readTomorrow("あした", agree("あした")))).toEqual(
      choices(readTomorrow("あした")),
    );
  });

  it("offers what only the romaji has, divided as it is in the line", () => {
    const line: FuriganaLine = {
      content: "青空と",
      labels: [label("あお", 0, 1), label("ぞら", 1, 2)],
      words: [blueSky],
      comparison: [
        { range: [0, 1], reading: "あお" },
        { range: [1, 2], reading: "ぞら", instead: "そら" },
        { range: [2, 3], reading: "と" },
      ],
    };
    expect(readingChoices(line, [0, 2]).at(0)).toEqual({
      segments: [
        ["青", "あお"],
        ["空", "そら"],
      ],
      reading: "あおそら",
      songs: 0,
      isCurrent: false,
      isFromRomaji: true,
    });
  });

  it.each([
    ["English", differ("あした", "tomorrow")],
    ["nothing", differ("あした", "")],
    [
      "a reading for more than the word",
      [{ range: [0, 3], reading: "あしたは", instead: "あすわ" }],
    ],
  ] as [string, ComparedPart[]][])(
    "does not offer romaji that has %s",
    (_, comparison) => {
      expect(choices(readTomorrow("あした", comparison))).toEqual(
        choices(readTomorrow("あした")),
      );
    },
  );
});

describe("settleDisputes", () => {
  /** 明日も and 明日は, generated as あした, but with a dispute in the first. */
  const [ashita, asu, myonichi] = tomorrow.readings;
  const generated = ["も", "は"].map((next): [string, string][] => [
    ["明日", "あした"],
    [next, next],
  ]);
  const words = [true, false].map((disputed) => [
    { ...tomorrow, readings: [{ ...ashita, disputed }, asu, myonichi] },
  ]);
  const settle = (romaji: string) =>
    settleDisputes(generated, words, romaji).map((line) =>
      line.map(([, reading]) => reading).join("|"),
    );

  it("follows the romaji, but only where the engines disagree", () => {
    expect(settle("asu mo\nasu wa")).toEqual(["アス|も", "あした|は"]);
    expect(settle("myounichi mo\nasu wa")).toEqual([
      "みょう|にち|も",
      "あした|は",
    ]);
  });

  it.each(["ashita mo\nashita wa", "mirai mo\nmirai wa", "asu wa", ""])(
    "changes nothing if the romaji agrees, or has no known reading: %j",
    (romaji) => {
      expect(settle(romaji)).toEqual(["あした|も", "あした|は"]);
    },
  );
});
