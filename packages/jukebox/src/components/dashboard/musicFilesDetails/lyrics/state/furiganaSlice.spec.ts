import { FURIGANA } from "lyrics-kit/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLyricsStore } from "./editorState";

const { getState } = useLyricsStore;

it("does not nest an Apply All reading inside an existing group", () => {
  const raw = "[00:01.000]大丈夫\n[00:01.000][fu]<だいじょうぶ,0,3>";
  getState().openDocument(1, { lrc: null, lrcx: raw });
  getState().furigana.applyPatternToAllLines("丈", "じょう");
  expect(getState().lrcx).toBe(raw);
});

/** 明日は twice, read あした, while the romaji says asu. */
beforeEach(() => {
  getState().setLrcx(
    [
      "[00:01.000]明日は",
      "[00:01.000][fu]<あした,0,2>",
      "[00:02.000]明日は",
      "[00:02.000][fu]<あした,0,2>",
    ].join("\n"),
  );
  getState().parse();
  getState().furigana.setVocaDbRomaji("asu wa\nasu wa");
});

const particle = { range: [2, 3], reading: "は" };
const different = [
  { range: [0, 2], reading: "あした", instead: "あす" },
  particle,
];
const same = [{ range: [0, 2], reading: "あす" }, particle];
const expectMatching = (...lines: object[]) =>
  vi.waitFor(() => {
    expect(getState().furigana.romajiMatching).toEqual(lines);
  });

function readFirstLineAsAsu() {
  const { furigana } = getState();
  furigana.setAutoApplyIdentical(false);
  furigana.replaceFurigana(0, [0, 2], [["明日", "あす"]]);
}

it("compares furigana with the romaji again after an edit", async () => {
  await expectMatching(different, different);
  const [, untouched] = getState().furigana.romajiMatching;
  readFirstLineAsAsu();
  await expectMatching(same, different);
  // The same object, so that other lines don't render again.
  expect(getState().furigana.romajiMatching[1]).toBe(untouched);
});

it("compares lines again that take over the furigana of another", async () => {
  readFirstLineAsAsu();
  await expectMatching(same, different);
  getState().furigana.applyIdenticalFurigana(0);
  await expectMatching(same, same);
});

it("clears the comparison for a song without romaji", async () => {
  await expectMatching(different, different);
  getState().furigana.setVocaDbRomaji("");
  await expectMatching();
});

it("applies a pattern to all lines, also to characters that take two places", () => {
  getState().setLrcx("[00:01.000]また𠮟る声\n[00:01.000][fu]<こえ,5,6>");
  getState().parse();
  getState().furigana.applyPatternToAllLines("𠮟る声", "しか,,ごえ");
  const [line] = getState().lyrics!.lines;
  expect(line.attachments[FURIGANA]?.attachment).toEqual([
    { content: "しか", range: [2, 4] },
    { content: "ごえ", range: [5, 6] },
  ]);
});

describe("replacing the furigana of a word", () => {
  const furiganaOf = (line: number) =>
    getState().lyrics!.lines[line].attachments[FURIGANA]?.attachment;
  const replace = (
    range: [number, number],
    ...groups: (string | [string, string])[]
  ) => getState().furigana.replaceFurigana(0, range, groups);

  beforeEach(() => {
    const lines = ["1", "2"].map(
      (second) =>
        `[00:0${second}.000]青空と星\n[00:0${second}.000][fu]<あお,0,1><ぞら,1,2><ほし,3,4>`,
    );
    getState().setLrcx(lines.join("\n"));
    getState().parse();
    getState().furigana.setAutoApplyIdentical(false);
  });

  it("replaces all of it, and nothing around it", () => {
    const star = { content: "ほし", range: [3, 4] };
    replace([0, 2], ["青空", "そら"]);
    expect(furiganaOf(0)).toEqual([{ content: "そら", range: [0, 2] }, star]);

    replace([0, 2], "青", ["空", "くう"]);
    expect(furiganaOf(0)).toEqual([{ content: "くう", range: [1, 2] }, star]);

    // As the API writes parts that need no furigana.
    replace([0, 3], ["青空", "あおぞら"], ["と", "と"]);
    expect(furiganaOf(0)).toEqual([
      { content: "あおぞら", range: [0, 2] },
      star,
    ]);

    replace([0, 2]);
    expect(furiganaOf(0)).toEqual([star]);
    replace([3, 4]);
    expect(furiganaOf(0)).toBeUndefined();
  });

  it("does the same to identical lines, if that is turned on", () => {
    const before = furiganaOf(1);
    replace([0, 2], ["青空", "そら"]);
    expect(furiganaOf(1)).toEqual(before);

    getState().furigana.setAutoApplyIdentical(true);
    replace([3, 4], ["星", "せい"]);
    expect(furiganaOf(1)).toEqual([
      { content: "そら", range: [0, 2] },
      { content: "せい", range: [3, 4] },
    ]);
  });
});
