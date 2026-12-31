import { expect, it } from "vitest";
import { useLyricsStore } from "../state/editorState";
const state = useLyricsStore.getState;
function open(lrcx: string) {
  state().openDocument(1, { lrcx, lrc: null });
  state().inlineTagging.populateDotsAndMarks();
  return state().inlineTagging;
}
it("preserves supplementary character endpoints and traverses graphemes", () => {
  const edit = open(
    "[00:01.000]𠮟A\n[00:01.000][tt]<0,0><400,2><1000,3>\ne\u0301👩‍🚀",
  );
  expect(state().lyrics?.lines[0].attachments.tags?.values[3]).toEqual([2]);
  edit.moveCursorRight();
  expect(state().inlineTagging.cursorPosition).toEqual([0, 2]);
  edit.setCursorPosition([1, 0]);
  edit.moveCursorRight();
  expect(state().inlineTagging.cursorPosition).toEqual([1, 2]);
  edit.moveCursorRight();
  expect(state().inlineTagging.cursorPosition).toEqual([1, 7]);
});
it("visits sparse rows and prevents creating a hole in a column", () => {
  const edit = open("A\n[dots]1,-1\nXYZ\n[dots]2,0,0,0\nD\n[dots]1,-1");
  edit.setDotCursorPosition([0, 1, 0]);
  edit.moveDotCursorDown();
  expect(state().inlineTagging.dotCursorPosition).toEqual([1, 0, 0]);
  edit.setDotCursorPosition([1, 0, 1]);
  edit.setMark(2.2);
  state().flushPendingEdits();
  expect(state().lrcx).not.toMatch(/\/2000|NaN/);
});
it("leaves a row without dots serializable after applying its pattern", () => {
  open("A\nA").applyMarksToIdenticalLines(0);
  expect(state().generate()).toBe("A\nA");
});
it("undoes the last subdot and replays from its time", () => {
  const edit = open(
    "[00:06.000]ABC\n[00:06.000][tags]6000,7000/7500,,\n[00:06.000][dots]1,2,1,-1",
  );
  edit.setDotCursorPosition([0, 2, 0]);
  const seeks: number[] = [];
  edit.dropMark((t) => seeks.push(t), 0.5);
  expect(state().lyrics?.lines[0].attachments.tags?.values[1]).toEqual([7]);
  expect(state().inlineTagging.dotCursorPosition).toEqual([0, 1, 1]);
  expect(seeks).toEqual([6]);
});
