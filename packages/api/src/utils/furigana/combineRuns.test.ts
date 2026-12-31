import { expect, it } from "vitest";
import { combineRuns } from "./combineRuns.js";

/** What an engine reads in a line, written as `{空|そら}と{海|うみ}`. */
function read(marked: string) {
  let line = "";
  const runs: { start: number; text: string; reading: string }[] = [];
  for (const [plain, text = plain, reading] of marked.matchAll(
    /\{(.+?)\|(.+?)\}|[^{]+/gu,
  )) {
    if (reading) runs.push({ start: line.length, text, reading });
    line += text;
  }
  return { line, runs };
}

const combine = (main: string, second: string) =>
  combineRuns(read(main).line, read(main).runs, read(second).runs);

/** The words that remain, with the second opinion after a slash. */
const summarize = (main: string, second: string) =>
  combine(main, second).map(({ text, reading, secondOpinion }) =>
    [`${text} ${reading}`, secondOpinion]
      .filter((part) => part !== undefined)
      .join(" / "),
  );

it("follows the main engine, and notes what the second reads instead", () => {
  expect(
    combine("その{身体|からだ}と{空|そら}", "その{身体|しんたい}と{空|そら}"),
  ).toEqual([
    {
      start: 2,
      text: "身体",
      reading: "からだ",
      next: "と",
      secondOpinion: "しんたい",
    },
    { start: 5, text: "空", reading: "そら", next: "\n" },
  ]);
});

it.each([
  [
    "{四|よん}{次元|じげん}",
    "{四次元|よじげん}",
    "四次元 よんじげん / よじげん",
  ],
  ["{可能|かのう}{性|せい}", "{可能性|かのうせい}", "可能性 かのうせい"],
  [
    "{最|さい}{高速|こうそく}",
    "{最高|さいこう}{速|そく}",
    "最高速 さいこうそく",
  ],
  ["{飛び込|とびこ}む", "{飛|と}び{込|こ}む", "飛び込 とびこ"],
  ["{嗚呼|ああ}!", "{嗚呼!|ああ}", "嗚呼! ああ"],
])("joins words that the engines divide differently: %s", (a, b, word) => {
  expect(summarize(a, b)).toEqual([word]);
});

it("goes by the main engine where the two never agree on a word", () => {
  const main = "{山川|やまかわ}".repeat(20);
  const second = `{山|やま}${"{川山|かわやま}".repeat(19)}{川|かわ}`;
  expect(summarize(main, second)).toEqual(
    Array<string>(20).fill("山川 やまかわ / "),
  );
});

it("takes a reading from whichever engine has one", () => {
  expect(summarize("{嗤|わら}う", "嗤う")).toEqual(["嗤 わら / "]);
  expect(summarize("嗤う", "{嗤|わら}う")).toEqual(["嗤 わら / "]);
  // The main engine doesn't read the number here.
  expect(summarize("2{次元|じげん}", "{2次元|にじげん}")).toEqual([
    "2次元 にじげん / ",
  ]);
});
