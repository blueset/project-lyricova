import { beforeEach, expect, it } from "vitest";
import { useLyricsStore } from "./editorState";

const { getState } = useLyricsStore;

function load(lrcx: string) {
  getState().setLrcx(lrcx);
  getState().parse();
  getState().tagging.setIsInExtrapolateMode(true);
}

function mark(index: number, time: number | null) {
  getState().tagging.setCursor(index);
  getState().tagging.setExtrapolateTagsAtCursor(time);
}

beforeEach(() => {
  getState().tagging.reset();
});

it("moves every recorded tap when the line is moved, or clears times but not dots", () => {
  load(
    "[00:01.000]AB\n[00:01.000][tags]1000/1250,1500,2000\n[00:01.000][dots]2,1,-1\n[00:01.000][tt]<0,0><500,1><1000,2>",
  );
  getState().tagging.setTimestampAtCursor(1.5);
  getState().flushPendingEdits();
  expect(getState().lrcx).toContain("[00:01.500][tags]1500/1750,2000,2500");
  getState().tagging.setTimestampAtCursor(NaN);
  getState().flushPendingEdits();
  expect(getState().lrcx).toBe("AB\n[dots]2,1,-1");
});

it("maps absolute and relative times consistently when clipping at zero", () => {
  load(
    "[00:01.000]AB\n[00:01.000][tags]1000,1500,2000\n[00:01.000][tt]<0,0><500,1><1000,2>\n[00:03.000]C\n[00:04.000]D",
  );
  mark(1, 1.75);
  mark(2, 2.75);
  getState().tagging.applyExtrapolation();
  expect(getState().lrcx).toContain("[00:00.000][tt]<0,0><250,1><750,2>");
});
it("rebases even sub-10 ms changes of the first tap", () => {
  load(
    "[00:01.000]A\n[00:01.000][tags]1000,2000\n[00:01.000][dots]1,-1\n[00:01.000][tt]<0,0><1000,1>",
  );
  getState().inlineTagging.setDotCursorPosition([0, 0, 0]);
  getState().inlineTagging.setMark(1.192);
  getState().flushPendingEdits();
  expect(getState().lrcx).toContain("[00:00.992][tt]<0,0><1008,1>");
});

it("preserves millisecond spacing when fitting a shift late in a long recording", () => {
  load("[90:00.001]A\n[90:00.002]B\n[90:30.000]C");
  mark(0, 5401.001);
  mark(1, 5401.002);
  getState().tagging.applyExtrapolation();
  expect(getState().lrcx).toBe("[90:01.001]A\n[90:01.002]B\n[90:31.000]C");
});

it.each([
  ["one point", 2, null],
  ["equal targets", 2, 4],
  ["reversed targets", 2, 3],
  ["duplicate source times", 1, 5],
  ["a non-finite target", 2, Infinity],
] as const)("does not rewrite the draft with %s", (_, second, target) => {
  const original = `[00:01.00]A\n[00:0${second}.00]B\n[00:03.00]C`;
  load(original);
  mark(0, 4);
  mark(1, target);
  getState().tagging.applyExtrapolation();
  expect(getState().lrcx).toBe(original);
});

it("discards stale fits when removing marks or restarting extrapolation", () => {
  const original = "[00:01.00]A\n[00:02.00]B";
  load(original);
  mark(0, 4);
  mark(1, 6);
  mark(1, null);
  mark(0, null);
  getState().tagging.applyExtrapolation();
  expect(getState().lrcx).toBe(original);
  mark(0, 4);
  mark(1, 6);
  getState().tagging.setIsInExtrapolateMode(false);
  getState().tagging.setIsInExtrapolateMode(true);
  getState().tagging.applyExtrapolation();
  expect(getState().lrcx).toBe(original);
});

it("ignores untimed and out-of-range marks and accepts a zero timestamp", () => {
  load("[00:01.000]A\nuntimed\n[00:03.000]B\n[00:04.000]C");
  mark(0, 0);
  mark(1, 1);
  mark(2, 4);
  mark(4, 6);
  expect(
    getState().tagging.extrapolateTags.filter((tag) => tag != null),
  ).toEqual([0, 4]);
  getState().tagging.applyExtrapolation();
  expect(getState().lrcx).toBe(
    "[00:00.000]A\nuntimed\n[00:04.000]B\n[00:06.000]C",
  );
});

it("does not reuse marks when another draft is parsed", () => {
  load("[00:01.00]A\n[00:02.00]B");
  mark(0, 4);
  mark(1, 6);
  const replacement = "[00:03.00]C\n[00:05.00]D";
  getState().setLrcx(replacement);
  getState().parse();
  getState().tagging.applyExtrapolation();
  expect(getState().lrcx).toBe(replacement);
});

it("scales relative word offsets and shifts absolute marks only once", () => {
  load(
    "[00:01.000]Ab\n[00:01.000][tt]<0,0><500,1><1000,2>\n[00:01.000][tags]1000,1500,2000\n[00:03.000]C",
  );
  mark(0, 3);
  mark(1, 7);
  getState().tagging.applyExtrapolation();
  expect(getState().lrcx).toBe(
    "[00:03.000]Ab\n[00:03.000][tt]<0,0><1000,1><2000,2>\n[00:03.000][tags]3000,4000,5000\n[00:07.000]C",
  );
  expect(getState().tagging.extrapolateTags).toEqual([]);
});
