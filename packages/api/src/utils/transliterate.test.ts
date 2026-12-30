import MeCab from "mecab-async";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readWithJaFurigana } from "./furigana/jaFurigana.js";
import { findRubyRuns, segmentedTransliteration } from "./transliterate.js";

vi.mock("../drizzle/client.js", () => ({ db: {} }));
// Whether it is installed depends on the machine.
vi.mock("./furigana/jaFurigana.js", () => ({ readWithJaFurigana: vi.fn() }));

beforeEach(() => {
  vi.mocked(readWithJaFurigana).mockImplementation(async (lines) =>
    lines.map(() => null),
  );
});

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

/** Let MeCab find these words in each line of the next text. */
function mockLines(...lines: [string, string][][]) {
  const rows = lines.flatMap((words, i) => [
    ...(i ? [["EOS"]] : []),
    ...words.map(([text, reading]) => [`${text}\u200C${reading}\u200C名詞`]),
  ]);
  vi.spyOn(MeCab.prototype, "parseSync").mockReturnValueOnce(rows);
  vi.spyOn(MeCab.prototype, "parse").mockImplementationOnce((_text, callback) =>
    callback(null as unknown as Error, rows),
  );
}
const mockWords = (...words: [string, string][]) => mockLines(words);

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

describe("karaoke furigana", () => {
  const karaoke = { language: "ja", type: "karaoke" } as const;

  it("replaces and splits readings by word and following character", async () => {
    mockWords(["描い", "カイ"], ["た", "タ"], ["青空", "アオゾラ"]);
    await expect(
      segmentedTransliteration("描いた青空", {
        ...karaoke,
        resolveRuby: async (runs) =>
          runs.map(({ text, reading, next }) => {
            if (text === "描" && next === "い") return [["描", "えが"]];
            if (text === "青空" && next === "\n") {
              return [
                ["青", "あお"],
                ["空", "ぞら"],
              ];
            }
            return [[text, reading]];
          }),
      }),
    ).resolves.toEqual([
      [
        ["描", "えが"],
        ["いた", "いた"],
        ["青", "あお"],
        ["空", "ぞら"],
      ],
    ]);
  });

  it("keeps results on their own lines, around blank lines and spaces", async () => {
    // MeCab isn't asked about the blank line.
    mockLines(
      [["空", "ソラ"]],
      [
        ["海", "ウミ"],
        [" 10月", "ジュウガツ"],
      ],
    );
    await expect(
      segmentedTransliteration("空\n\n海 10月", {
        ...karaoke,
        // The space belongs to the line, not to the word being looked up.
        resolveRuby: async (runs) =>
          runs.map(({ text, reading }) => [[text, `${text}:${reading}`]]),
      }),
    ).resolves.toEqual([
      [["空", "空:そら"]],
      [],
      [
        ["海", "海:うみ"],
        [" ", " "],
        ["10月", "10月:じゅうがつ"],
      ],
    ]);
  });

  it("does not reinterpret a reading written in the lyrics", async () => {
    mockWords(["\uE000", "*"], ["空", "ソラ"]);
    await expect(
      segmentedTransliteration("宇宙(そら)と空", {
        ...karaoke,
        resolveRuby: async (runs) => runs.map(({ text }) => [[text, "から"]]),
      }),
    ).resolves.toEqual([
      [
        ["宇宙", "そら"],
        ["と", "と"],
        ["空", "から"],
      ],
    ]);
  });

  it("keeps every space, even before a word that has its reading", async () => {
    await expect(
      segmentedTransliteration("空 命(いのち) ", karaoke),
    ).resolves.toEqual([
      [
        ["空", "そら"],
        [" ", " "],
        ["命", "いのち"],
        [" ", " "],
      ],
    ]);
  });

  it("adds no ruby to words written in kana alone", async () => {
    mockWords(["ういい、", "ウイー"], ["3つ", "ミッツ"]);
    await expect(
      segmentedTransliteration("ういい、3つ", karaoke),
    ).resolves.toEqual([
      [
        ["ういい、", "ういい、"],
        ["3つ", "みっつ"],
      ],
    ]);
  });

  it("shows kana and silent punctuation inside a word without ruby", async () => {
    mockWords(["10月!", "ジュウガツ"]);
    await expect(
      segmentedTransliteration("10月!", {
        ...karaoke,
        resolveRuby: async () => [
          [
            ["10", "じゅう"],
            ["月", "がつ"],
            ["!", ""],
          ],
        ],
      }),
    ).resolves.toEqual([
      [
        ["10", "じゅう"],
        ["月", "がつ"],
        ["!", "!"],
      ],
    ]);
  });
});

it("finds the kanji runs of many lines without losing their order", async () => {
  const lines = Array.from({ length: 250 }, (_, i) =>
    i % 3 ? "東京の空" : i % 2 ? "" : "かな",
  );
  const runs = await findRubyRuns(lines);
  expect(runs).toHaveLength(250);
  expect(runs[249]).toEqual([]);
  expect(runs[250 - 2]).toEqual([
    { start: 0, text: "東京", reading: "とうきょう", next: "の" },
    { start: 3, text: "空", reading: "そら", next: "\n" },
  ]);
});

it("finds words in lines that end in any kind of space", async () => {
  const runs = await findRubyRuns(["空 ", "空\u3000", "空\u00a0"]);
  expect(runs.map((line) => line.map(({ text }) => text))).toEqual([
    ["空"],
    ["空"],
    ["空"],
  ]);
});

it.each([
  [
    "小・中学校",
    "ショウチュウガッコウ",
    [["小・中学校", "しょうちゅうがっこう"]],
  ],
  [
    "「空」を見る。",
    "ソラヲミル",
    [
      ["空", "そら"],
      ["見", "み"],
    ],
  ],
  ["珈琲", "コーヒー", [["珈琲", "こーひー"]]],
  ["お珈琲を", "オコーヒーヲ", [["珈琲", "こーひー"]]],
])("finds what the kanji in %s are read as", async (text, reading, found) => {
  mockWords([text, reading]);
  const [runs] = await findRubyRuns([text]);
  expect(runs.map((run) => [run.text, run.reading])).toEqual(found);
});

it("reads lines with characters that change what MeCab returns", async () => {
  const lines = ["空\t海", "It's 空\\n海", "空\\c海", "空\0海", "空"];
  const runs = await findRubyRuns(lines);
  expect(runs.map((line) => line.map(({ text }) => text).join(""))).toEqual([
    "空海",
    "空海",
    "空海",
    "空海",
    "空",
  ]);
  expect(runs[1][1].start).toBe(lines[1].indexOf("海"));
});

it("passes over lines that would make MeCab fail", async () => {
  // Together, the last ones are more than one command can take.
  const long = Array<string>(30).fill("空の".repeat(1000));
  const lines = ["東京", "空の".repeat(3000), "空", ...long, "空"];
  const runs = await findRubyRuns(lines);
  expect(runs.map(({ length }) => length)).toEqual([
    ...[1, 0, 1],
    ...long.map(() => 1000),
    1,
  ]);
  // It has very many ways to divide this.
  await expect(findRubyRuns(["仕".repeat(2500)])).resolves.toHaveLength(1);
});

it("takes little time to look for readings that are written in lyrics", async () => {
  const text = "漢".repeat(60_000);
  await expect(
    segmentedTransliteration(text, { language: "ja", type: "karaoke" }),
  ).resolves.toEqual([[[text, text]]]);
});

it("runs few programs, however many lines there are", async () => {
  const parse = vi.spyOn(MeCab.prototype, "parse");
  await expect(
    findRubyRuns(["", "かな。", "ラララ♪", "LOVE"]),
  ).resolves.toEqual([[], [], [], []]);
  expect(parse).not.toHaveBeenCalled();
  expect(readWithJaFurigana).not.toHaveBeenCalled();

  const runs = await findRubyRuns(Array<string>(3000).fill("空"));
  expect(runs.flat()).toHaveLength(3000);
  expect(parse).toHaveBeenCalledOnce();
});

it("limits how many programs run at once, over all requests", async () => {
  let running = 0;
  let most = 0;
  vi.spyOn(MeCab.prototype, "parse").mockImplementation((_text, callback) => {
    most = Math.max(most, ++running);
    setTimeout(() => {
      running--;
      callback(null as unknown as Error, []);
    }, 5);
  });
  await Promise.all(Array.from({ length: 12 }, () => findRubyRuns(["空"])));
  expect(most).toBe(4);
});

it("reads with ja-furigana, and asks MeCab for a second opinion", async () => {
  vi.mocked(readWithJaFurigana).mockResolvedValueOnce([
    [
      { text: "身体", reading: "からだ" },
      { text: "が" },
      { text: "見える", reading: "みえる" },
    ],
    null,
  ]);
  mockLines(
    [
      ["身体", "シンタイ"],
      ["が", "ガ"],
      ["見える", "ミエル"],
    ],
    [["身体", "シンタイ"]],
  );
  await expect(findRubyRuns(["身体が見える", "身体"])).resolves.toEqual([
    [
      {
        start: 0,
        text: "身体",
        reading: "からだ",
        next: "が",
        secondOpinion: "しんたい",
      },
      { start: 3, text: "見", reading: "み", next: "え" },
    ],
    // MeCab reads alone what ja-furigana couldn't be used for.
    [{ start: 0, text: "身体", reading: "しんたい", next: "\n" }],
  ]);
});

it("takes any character, in words and in what ja-furigana can't read", async () => {
  // Half of a regular expression, for example.
  vi.mocked(readWithJaFurigana).mockResolvedValueOnce([
    [{ text: "ダンスA (" }, { text: "空", reading: "そら" }, { text: ")" }],
    [{ text: "(笑", reading: "わらい" }],
  ]);
  mockLines(
    [
      ["ダンスA (", "*"],
      ["空", "ソラ"],
      [")", "*"],
    ],
    [["(笑", "ワライ"]],
  );
  await expect(findRubyRuns(["ダンスA (空)", "(笑"])).resolves.toEqual([
    [{ start: 6, text: "空", reading: "そら", next: ")" }],
    [{ start: 1, text: "笑", reading: "わらい", next: "\n" }],
  ]);
});

it("has no second opinion on lines that MeCab can't take", async () => {
  const rest = "ら".repeat(3000);
  vi.mocked(readWithJaFurigana).mockResolvedValueOnce([
    [{ text: "空", reading: "そら" }, { text: rest }],
  ]);
  await expect(findRubyRuns([`空${rest}`])).resolves.toEqual([
    [{ start: 0, text: "空", reading: "そら", next: "ら" }],
  ]);
});
