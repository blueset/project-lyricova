import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import MeCab from "mecab-async";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import {
  findFuriganaWords,
  listFuriganaFixes,
  listFuriganaWords,
  resolveRuby,
  setFuriganaFix,
} from "./library.js";

const state = vi.hoisted(() => ({
  library: "",
  jaFurigana: {} as Record<string, { text: string; reading?: string }[]>,
  tables: {} as Record<string, unknown[][]>,
  inserted: [] as unknown[][],
}));

vi.mock("../secret.js", () => ({
  get MUSIC_FILES_PATH() {
    return state.library;
  },
}));
// MeCab reads the lines that this doesn't have alone.
vi.mock("./jaFurigana.js", () => ({
  readWithJaFurigana: async (lines: string[]) =>
    lines.map((line) => state.jaFurigana[line] ?? null),
}));
// The real query builder, with stored rows instead of a server.
vi.mock("../../drizzle/client.js", async () => {
  const { drizzle } = await import("drizzle-orm/mysql-proxy");
  return {
    db: drizzle(async (sql, params) => {
      const [, table] = /(?:from|into) `(\w+)`/.exec(sql)!;
      if (sql.startsWith("insert")) {
        state.inserted.push([table, ...params]);
        return { rows: [{ insertId: 0, affectedRows: 1 }] };
      }
      const rows = state.tables[table] ?? [];
      // The first music file has 1 as its ID, and so on.
      return {
        rows: sql.includes("`id` = ?")
          ? rows.slice(Number(params[0]) - 1, Number(params[0]))
          : rows,
      };
    }),
  };
});

const run = (text: string, reading: string, next = "\n") => ({
  text,
  reading,
  next,
});
const song = (name: string, ...lines: [text: string, furigana: string][]) =>
  writeFile(
    join(state.library, `${name}.lrcx`),
    lines
      .map(([text, furigana], i) => {
        const time = `[00:0${i}.000]`;
        return `${time}${text}\n${time}[fu]${furigana}`;
      })
      .join("\n"),
  );

/** What the engine reads in these tests: 描 is always か. */
const engine: Record<string, string> = {
  描い: "カイ",
  た: "タ",
  く: "ク",
  描: "カ",
  夢: "ユメ",
  "10月!": "ジュウガツ",
  空: "ソラ",
  青春: "セイシュン",
  時雨: "ジサメ",
};

beforeEach(async () => {
  state.library = await mkdtemp(join(tmpdir(), "lyricova-library-"));
  state.inserted = [];
  state.jaFurigana = {};
  state.tables = { MusicFiles: [["a.mp3"], ["b.flac"], [null]] };
  vi.spyOn(MeCab.prototype, "parse").mockImplementation((text, callback) =>
    callback(
      null as unknown as Error,
      text.split("\n").flatMap((line, i) => {
        const words = line.match(/描い|青春|時雨|10月!|./gu) ?? [];
        return [
          ...(i ? [["EOS"]] : []),
          ...words.map((word) => [`${word}\u200C${engine[word]}\u200C`]),
        ];
      }),
    ),
  );
  await song("a", ["描いた夢", "<えが,0,1><ゆめ,3,4>"]);
  await song("b", ["空描く", "<そら,0,1><えが,1,2>"]);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(state.library, { recursive: true });
});

it("applies what two annotated songs agree on", async () => {
  await expect(
    resolveRuby([run("描", "か", "い"), run("空", "そら")]),
  ).resolves.toEqual([[["描", "えが"]], [["空", "そら"]]]);
});

it("respects a fix that was turned off", async () => {
  state.tables.FuriganaFixes = [["描", "か", "えが", 0]];
  await expect(resolveRuby([run("描", "か", "い")])).resolves.toEqual([
    [["描", "か"]],
  ]);
  await expect(listFuriganaFixes()).resolves.toEqual([
    {
      text: "描",
      engineReading: "か",
      reading: "えが",
      contexts: [],
      songs: 2,
      totalSongs: 2,
      listed: true,
      enabled: false,
    },
  ]);
});

it("holds back a reading no dictionary lists until it is turned on", async () => {
  await song("a", ["描いた夢", "<えが,0,1><きぼう,3,4>"]);
  await song("b", ["空描く夢", "<そら,0,1><えが,1,2><きぼう,3,4>"]);
  await expect(resolveRuby([run("夢", "ゆめ")])).resolves.toEqual([
    [["夢", "ゆめ"]],
  ]);
  state.tables.FuriganaFixes = [["夢", "ゆめ", "きぼう", 1]];
  await expect(resolveRuby([run("夢", "ゆめ")])).resolves.toEqual([
    [["夢", "きぼう"]],
  ]);
});

it("writes a reading as songs do, whichever way its switch was saved", async () => {
  await song("a", ["青春の夢", "<アオ,0,1><ハル,1,2><ゆめ,3,4>"]);
  await song("b", ["青春の空", "<アオ,0,1><ハル,1,2><そら,3,4>"]);
  await setFuriganaFix({
    text: "青春",
    engineReading: "せいしゅん",
    reading: "アオハル",
    enabled: true,
  });
  expect(state.inserted).toEqual([
    ["FuriganaFixes", "青春", "せいしゅん", "あおはる", true, true],
  ]);
  state.tables.FuriganaFixes = [["青春", "せいしゅん", "あおはる", 1]];
  await expect(resolveRuby([run("青春", "せいしゅん", "の")])).resolves.toEqual(
    [
      [
        ["青", "アオ"],
        ["春", "ハル"],
      ],
    ],
  );
});

it("learns from lyrics saved while it is running", async () => {
  await resolveRuby([run("描", "か", "い")]);
  const file = join(state.library, "b.lrcx");
  await song("b", ["空描く", "<そら,0,1><か,1,2>"]);
  await utimes(file, new Date(), new Date(Date.now() + 5000));
  await expect(resolveRuby([run("描", "か", "い")])).resolves.toEqual([
    [["描", "か"]],
  ]);
});

it("prefers a saved split, then songs, then dictionaries", async () => {
  await song("a", ["描いた夢空", "<えが,0,1><ゆ,3,4><めぞら,4,5>"]);
  engine.夢空 = "ユメゾラ";
  vi.mocked(MeCab.prototype.parse).mockImplementation((_text, callback) =>
    callback(null as unknown as Error, [
      ["描い\u200Cカイ\u200C"],
      ["た\u200Cタ\u200C"],
      ["夢空\u200Cユメゾラ\u200C"],
    ]),
  );
  state.tables.FuriganaMappings = [
    ["青空", "あおぞら", "青空", "あおぞら", "manual"],
  ];
  await expect(
    resolveRuby([
      run("青空", "あおぞら"),
      run("夢空", "ゆめぞら"),
      run("星空", "ほしぞら"),
      run("宇宙", "そら"),
    ]),
  ).resolves.toEqual([
    [["青空", "あおぞら"]],
    [
      ["夢", "ゆ"],
      ["空", "めぞら"],
    ],
    [
      ["星", "ほし"],
      ["空", "ぞら"],
    ],
    [["宇宙", "そら"]],
  ]);
});

describe("words to choose a reading for", () => {
  /** 青 read アオ and 春 read ハル, written as `青[アオ]春[ハル]`. */
  const reading = (word: string, songs = 0, share = 0, disputed = false) => ({
    segments: Array.from(word.matchAll(/(.+?)\[(.+?)\]/gu), (part) =>
      part.slice(1),
    ),
    songs,
    share,
    disputed,
  });

  it("offers readings from songs, then the engine and dictionaries", async () => {
    await song("a", ["青春の夢", "<アオ,0,1><ハル,1,2><ゆめ,3,4>"]);
    await song("b", ["描く青春", "<えが,0,1><アオ,2,3><ハル,3,4>"]);
    await expect(findFuriganaWords("あの青春\n\n描く")).resolves.toEqual([
      [
        {
          start: 2,
          end: 4,
          readings: [
            reading("青[アオ]春[ハル]", 2, 1),
            reading("青[せい]春[しゅん]"),
          ],
        },
      ],
      [],
      [
        {
          start: 0,
          end: 1,
          readings: [
            reading("描[えが]", 1, 1),
            reading("描[か]"),
            reading("描[びょう]"),
          ],
        },
      ],
    ]);
    // Looking words up is no reason to remember them.
    expect(state.inserted).toEqual([]);
  });

  it("offers five readings, or all that songs and engines use", async () => {
    const [[{ readings }]] = await findFuriganaWords("空");
    expect(readings).toHaveLength(5);
    expect(readings[0]).toEqual(reading("空[そら]", 1, 1));

    // Neither is what gets generated, which is そら.
    const used = ["から", "カラ", "うつろ", "あお", "てん", "うえ"];
    state.tables.MusicFiles = used.map((_, i) => [`${i}.mp3`]);
    for (const [i, ruby] of used.entries()) {
      await song(`${i}`, [`${i}空`, `<${ruby},1,2>`]);
    }
    const [[word]] = await findFuriganaWords("空");
    expect(word.readings.map(({ segments: [[, ruby]] }) => ruby)).toEqual([
      "から",
      "うつろ",
      "あお",
      "てん",
      "うえ",
      "そら",
    ]);
  });

  it("offers what each engine reads, and tells if they disagree", async () => {
    state.jaFurigana["時雨"] = [{ text: "時雨", reading: "しぐれ" }];
    const [[word]] = await findFuriganaWords("時雨");
    expect(word.readings).toEqual([
      reading("時雨[しぐれ]", 0, 0, true),
      reading("時[じ]雨[さめ]"),
      reading("時[じ]雨[う]"),
      reading("時[し]雨[ぐ]"),
    ]);
  });

  it("follows your songs where the engines disagree", async () => {
    engine.描 = "エガ";
    onTestFinished(() => {
      engine.描 = "カ";
    });
    for (const line of ["描いた夢", "空描く", "描く"]) {
      state.jaFurigana[line] = Array.from(line, (text) =>
        text === "描" ? { text, reading: "か" } : { text },
      );
    }
    const [[word]] = await findFuriganaWords("描く");
    expect(word.readings.slice(0, 2)).toEqual([
      reading("描[えが]", 2, 1),
      reading("描[か]"),
    ]);
  });

  it("does not count what is saved for the same file", async () => {
    await song("a", ["描いた夢", "<か,0,1><きぼう,3,4>"]);
    const readingsFor = async (fileId?: number) => {
      const [[word]] = await findFuriganaWords("夢", fileId);
      return word.readings.slice(0, 2);
    };
    const saved = [reading("夢[きぼう]", 1, 1), reading("夢[ゆめ]")];
    await expect(readingsFor()).resolves.toEqual(saved);
    await expect(readingsFor(2)).resolves.toEqual(saved);
    await expect(readingsFor(3)).resolves.toEqual(saved); // has no path
    const others = await readingsFor(1);
    expect(others[0]).toEqual(reading("夢[ゆめ]"));
    expect(others[1].songs).toBe(0);
  });

  it("finds nothing in lyrics without kanji", async () => {
    await expect(findFuriganaWords("ラララ\n")).resolves.toEqual([[], []]);
  });

  it("divides them as saved, and leaves punctuation without ruby", async () => {
    state.tables.FuriganaMappings = [
      ["青春", "せいしゅん", "青春", "せいしゅん", "manual"],
    ];
    const [[youth, october]] = await findFuriganaWords("青春の10月!");
    expect(youth.readings).toEqual([reading("青春[せいしゅん]")]);
    expect(october.readings).toEqual([reading("10[じゅう]月[がつ]![!]")]);
  });
});

it("records a new word once, even when a chorus repeats it", async () => {
  state.tables.FuriganaMappings = [
    ["青空", "あおぞら", null, null, "automatic"],
  ];
  await resolveRuby([
    run("青春", "せいしゅん"),
    run("青空", "あおぞら"),
    run("空", "そら"),
    run("青春", "せいしゅん"),
  ]);
  expect(state.inserted).toEqual([["FuriganaMappings", "青春", "せいしゅん"]]);
});

it("lists words with the split that would be used", async () => {
  state.tables.FuriganaMappings = [
    // Saved by the old splitter, which left 子 without a reading.
    ["獅子", "しし", "獅,子", "しし,", "automatic"],
    ["身体", "からだ", null, null, "automatic"],
    ["宇宙", "そら", null, null, "automatic"],
  ];
  await expect(listFuriganaWords()).resolves.toMatchObject([
    { text: "獅子", segmentedText: "獅,子", segmentedFurigana: "し,し" },
    { text: "身体", segmentedText: "身体", segmentedFurigana: "からだ" },
    { text: "宇宙", segmentedText: null, segmentedFurigana: null },
  ]);
});

it("still generates furigana when it can't learn, then tries again", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await song("a", ["描いた空", "<えが,0,1><そら,3,4>"]);
  vi.mocked(MeCab.prototype.parse).mockImplementationOnce((_text, callback) =>
    callback(new Error("MeCab failed"), []),
  );
  await expect(resolveRuby([run("星空", "ほしぞら")])).resolves.toEqual([
    [
      ["星", "ほし"],
      ["空", "ぞら"],
    ],
  ]);
  expect(log).toHaveBeenCalledOnce();
  await expect(resolveRuby([run("描", "か", "い")])).resolves.toEqual([
    [["描", "えが"]],
  ]);
});

it("tells the dashboard when it can't learn", async () => {
  await song("a", ["夢描いた", "<ゆめ,0,1><えが,1,2>"]);
  vi.mocked(MeCab.prototype.parse).mockImplementationOnce((_text, callback) =>
    callback(new Error("MeCab failed"), []),
  );
  await expect(listFuriganaFixes()).rejects.toThrow("MeCab failed");
});
