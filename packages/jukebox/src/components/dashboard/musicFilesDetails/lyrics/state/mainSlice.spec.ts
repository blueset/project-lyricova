import { expect, it } from "vitest";
import { useLyricsStore } from "./editorState";

import { lyricsAnalysis } from "@/frontendUtils/lyricsCheck";
import { Lyrics } from "lyrics-kit/core";
const state = useLyricsStore.getState;
it("gives the same spelling advice for repeated analysis", () => {
  const text = new Lyrics("[00:01.000]一绪");
  expect(
    Array.from({ length: 3 }, () => lyricsAnalysis(text).hasSimplifiedJapanese),
  ).toEqual([true, true, true]);
});

it("keeps the original buffer when visiting Inline without a timing edit", () => {
  const raw =
    "[00:01.00]Hi\r\n[00:01.00][tt]<0,0><700,2><1500>\r\n[00:01.00][custom]x";
  state().setLrcx(raw);
  state().parse();
  state().inlineTagging.populateDotsAndMarks();
  expect(state().generate()).toBe(raw);
});

it("isolates returning sessions and restores exact text on structured undo", () => {
  const saved = { lrc: "[00:01.00]Hi", lrcx: null };
  state().openDocument(12, saved);
  const first = state().stamp;
  state().commitEdit("Replace", (doc) => {
    doc.lines[0].content = "New";
  });
  expect(state().generate()).toContain("New");
  expect(state().stamp.revision).toBe(first.revision + 1);
  state().undoEdit();
  expect(state().lrcx).toBe(saved.lrc);
  state().openDocument(12, saved);
  expect(state().isCurrent(first)).toBe(false);
});
