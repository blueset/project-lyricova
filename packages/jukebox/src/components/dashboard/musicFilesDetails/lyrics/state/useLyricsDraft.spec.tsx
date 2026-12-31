import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLyricsStore } from "./editorState";
import {
  lyricsDraftKey,
  loadLyricsDraft,
  LYRICS_DRAFT_AUTOSAVE_DELAY,
  persistLyricsDraft,
} from "./lyricsDraft";
import { useLyricsDraft } from "./useLyricsDraft";
import { fileChanges } from "../saveLyrics";

const SAVED_LRC = "[00:01.00]Saved";
const SAVED_LRCX = "[00:01.00]Saved";
const DRAFT_LRC = "[00:01.00]Draft";
const DRAFT_LRCX = "[00:01.00]Draft";

function renderDraft() {
  return renderHook(() =>
    useLyricsDraft({
      fileId: 12,
      initialLrc: SAVED_LRC,
      initialLrcx: SAVED_LRCX,
      isOpen: true,
    }),
  );
}

function recoverCheckpoint(unmount: () => void) {
  act(() => vi.advanceTimersByTime(LYRICS_DRAFT_AUTOSAVE_DELAY));
  const key = lyricsDraftKey(12);
  const checkpoint = localStorage.getItem(key);
  expect(checkpoint).not.toBeNull();
  // Unmount performs a final flush; a crash only leaves the earlier checkpoint.
  unmount();
  localStorage.setItem(key, checkpoint!);
  const { result } = renderDraft();
  act(() => result.current.recoverDraft());
  expect(result.current.isReady).toBe(true);
  return useLyricsStore.getState().lyrics!.lines;
}

describe("useLyricsDraft", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });

  afterEach(() => {
    act(() => {
      vi.runOnlyPendingTimers();
    });
    vi.useRealTimers();
    localStorage.clear();
  });

  it("checkpoints continuous capture without regenerating on each tap", () => {
    const { result } = renderDraft();
    const state = useLyricsStore.getState;
    act(() => {
      state().setLrcx(
        "A".repeat(30) + "\n[dots]" + Array(30).fill(1).join(","),
      );
      state().parse();
      for (let i = 0; i < 22; i++) {
        state().inlineTagging.recordEdge(i / 10, "down");
        vi.advanceTimersByTime(100);
      }
    });
    expect(
      loadLyricsDraft(localStorage, 12)?.pendingTiming?.length,
    ).toBeGreaterThanOrEqual(19);
    expect(state().lrcx).not.toContain("[tags]");
    act(() => result.current.flushDraft());
    expect(loadLyricsDraft(localStorage, 12)?.lrcx).toContain(
      "[tags]0,100,200,300",
    );
  });

  it("replays taps in the checkpoint's editor order after crossing another start", () => {
    const { unmount } = renderDraft();
    const state = useLyricsStore.getState;
    act(() => {
      state().setLrcx(
        "[00:01.00]A\n[00:01.00][dots]1,-1\n[00:02.00]B\n[00:02.00][dots]1,-1",
      );
      state().parse();
      state().inlineTagging.recordEdge(3, "down");
      state().flushPendingEdits();
      state().inlineTagging.recordEdge(4, "up");
    });
    const rows = recoverCheckpoint(unmount);
    expect(
      rows.map((line) => [
        line.content,
        line.position,
        line.attachments.tags?.values,
      ]),
    ).toEqual([
      ["A", 3, [[3], [4]]],
      ["B", 2, undefined],
    ]);
  });

  it("refuses an unidentifiable timing checkpoint instead of guessing its row", () => {
    const lrcx = "[00:03.000]A\n[00:02.000]B";
    persistLyricsDraft(
      localStorage,
      12,
      {
        lrc: SAVED_LRC,
        lrcx,
        pendingTiming: [{ seq: 1, row: 0, column: 0, tap: 0, fileMs: 4000 }],
      },
      { lrc: SAVED_LRC, lrcx: SAVED_LRCX },
    );
    const { result } = renderDraft();
    act(() => result.current.recoverDraft());
    expect(result.current.isReady).toBe(false);
    expect(loadLyricsDraft(localStorage, 12)?.pendingTiming).toHaveLength(1);
    expect(useLyricsStore.getState().lrcx).toBe(SAVED_LRCX);
  });

  it("checkpoints a paired overwrite undo across a flush without serializing in the handler", () => {
    const { unmount } = renderDraft();
    const state = useLyricsStore.getState;
    act(() => {
      state().setLrcx(
        "[00:01.000]A\n[00:01.000][dots]1,-1\n[00:01.000][tags]1000,2000\nB\n[dots]1",
      );
      state().parse();
      state().inlineTagging.recordEdge(1.5, "down");
      state().flushPendingEdits();
      const checkpoint = state().lrcx;
      state().inlineTagging.recordEdge(4, "up");
      state().inlineTagging.dropMark();
      expect(state().lrcx).toBe(checkpoint);
      state().inlineTagging.setDotCursorPosition([1, 0, 0]);
      state().inlineTagging.recordEdge(5, "down");
    });
    const [a, b] = recoverCheckpoint(unmount);
    expect(a.position).toBe(1);
    expect(a.attachments.tags?.values).toEqual([[1], [2]]);
    expect(a.attachments.tt).toBeUndefined();
    expect(b.position).toBe(5);
  });

  it("restores an untimed onset after Backspace and checkpoints Delete without serialization", () => {
    const { unmount } = renderDraft();
    const state = useLyricsStore.getState;
    const raw = "A\n[dots]1,-1\nB\n[dots]2\n[tags]1000/2000";
    act(() => {
      state().setLrcx(raw);
      state().parse();
      const edit = state().inlineTagging;
      edit.recordEdge(0, "down");
      edit.recordEdge(1, "up");
      edit.dropMark();
      edit.setDotCursorPosition([1, 0, 1]);
      edit.clearTap();
      expect(state().lrcx).toBe(raw);
    });
    const [a, b] = recoverCheckpoint(unmount);
    expect(a.position).toBeNaN();
    expect(a.attachments.tags).toBeUndefined();
    expect(b.attachments.tags?.values).toEqual([[1]]);
  });

  it("autosaves after the configured debounce", () => {
    renderDraft();

    act(() => {
      useLyricsStore.getState().setLrc(DRAFT_LRC);
      vi.advanceTimersByTime(LYRICS_DRAFT_AUTOSAVE_DELAY - 1);
    });
    expect(loadLyricsDraft(localStorage, 12)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(loadLyricsDraft(localStorage, 12)).toMatchObject({
      lrc: DRAFT_LRC,
      baseLrc: SAVED_LRC,
    });
  });

  it("autosaves a recovered line with multiple marks and a skipped character", () => {
    const lrcx = [
      "[00:01.000]A",
      "[00:01.000][tags]1000,2000",
      "[00:01.000][tt]<0,0><1000,1>",
      "",
      "[dots]0",
      "BCD",
      "[dots]2,0,1,-1",
    ].join("\n");
    persistLyricsDraft(
      localStorage,
      12,
      { lrc: DRAFT_LRC, lrcx },
      { lrc: SAVED_LRC, lrcx: SAVED_LRCX },
    );
    const { result } = renderDraft();
    act(() => result.current.recoverDraft());
    act(() => {
      const { inlineTagging } = useLyricsStore.getState();
      inlineTagging.populateDotsAndMarks();
      inlineTagging.setDotCursorPosition([2, 0, 0]);
      for (const time of [3.2, 3.45, 3.7, 4.2]) {
        inlineTagging.setMark(time);
        inlineTagging.moveDotCursorRight();
      }
      vi.runAllTimers();
    });
    const saved = loadLyricsDraft(localStorage, 12)?.lrcx;
    expect(saved).toContain("[00:01.000][tags]1000,2000");
    expect(saved).toContain("[00:03.000][tags]3000/3250,,3500,4000");
    expect(saved).toContain("[00:03.000][tt]<0,0><500,2><1000,3>");
  });

  it("keeps the next line's dots separate when resuming after a single late mark", () => {
    const { result } = renderDraft();
    act(() => {
      const state = useLyricsStore.getState();
      state.setLrcx("ABC\n[dots]1,0,1,-1\nD\n[dots]1,-1");
      state.parse();
      state.inlineTagging.setDotCursorPosition([0, 2, 0]);
      state.inlineTagging.setMark(2.2);
      state.flushPendingEdits();
      state.parse();
      expect(
        useLyricsStore.getState().lyrics?.lines[1].attachments.dots?.values,
      ).toEqual([1, -1]);
      state.inlineTagging.moveDotCursorRight();
      state.inlineTagging.setMark(3.2);
      state.flushPendingEdits();
    });
    expect(useLyricsStore.getState().lrcx).toContain("[tags],,2000,3000");
    act(() => {
      useLyricsStore.getState().inlineTagging.dropMark();
      result.current.flushDraft();
    });
    const saved = loadLyricsDraft(localStorage, 12)?.lrcx;
    expect(saved).toContain("[00:02.000][tags],,2000,");
    expect(saved).toContain("[00:02.000][tt]<0,2>");
  });

  it("does not create gaps when backspacing over untimed dots before tagging at zero", () => {
    renderDraft();
    act(() => {
      const state = useLyricsStore.getState();
      state.setLrcx("ABC\n[dots]1,0,1,-1");
      state.parse();
      state.inlineTagging.setDotCursorPosition([0, 3, 0]);
      state.inlineTagging.dropMark();
      state.flushPendingEdits();
      expect(useLyricsStore.getState().inlineTagging.dotCursorPosition).toEqual(
        [0, 3, 0],
      );
      state.inlineTagging.setDotCursorPosition([0, 0, 0]);
      state.inlineTagging.setMark(0.1);
      state.flushPendingEdits();
      state.inlineTagging.moveDotCursorRight();
      state.inlineTagging.setMark(1.2);
      state.flushPendingEdits();
    });
    const { lrcx } = useLyricsStore.getState();
    expect(lrcx).toContain("[00:00.000][tags]0,,1000");
    expect(lrcx).toContain("[00:00.000][tt]<0,0><1000,2>");
  });

  it("flushes a pending edit when the page is hidden", () => {
    renderDraft();

    act(() => {
      useLyricsStore.getState().setLrc(DRAFT_LRC);
      window.dispatchEvent(new Event("pagehide"));
    });

    expect(loadLyricsDraft(localStorage, 12)).toMatchObject({
      lrc: DRAFT_LRC,
    });
  });

  it("keeps the exact source on pagehide before parsing finishes", () => {
    renderDraft();
    act(() => {
      useLyricsStore.getState().setLrcx(DRAFT_LRCX);
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(loadLyricsDraft(localStorage, 12)?.lrcx).toBe(DRAFT_LRCX);
    expect(useLyricsStore.getState().lrcx).toBe(DRAFT_LRCX);
  });

  it("does not normalize an untouched source into a recovery draft", () => {
    const { unmount } = renderDraft();
    unmount();
    expect(loadLyricsDraft(localStorage, 12)).toBeNull();
  });

  it("flushes pending translations against the previous file's own baseline", () => {
    const { rerender } = renderHook(
      ({ id, text }) =>
        useLyricsDraft({
          fileId: id,
          initialLrc: text,
          initialLrcx: text,
          isOpen: true,
        }),
      { initialProps: { id: 12, text: SAVED_LRC } },
    );
    act(() => {
      useLyricsStore.getState().translations.setTextareaValue("Translated");
    });
    rerender({ id: 13, text: "[00:02.00]Other" });
    expect(loadLyricsDraft(localStorage, 12)).toMatchObject({
      lrc: SAVED_LRC,
      baseLrc: SAVED_LRC,
      baseLrcx: SAVED_LRCX,
      lrcx: expect.stringContaining("[tr]Translated"),
    });
    act(() => {
      vi.runAllTimers();
    });
    expect(loadLyricsDraft(localStorage, 13)).toBeNull();
  });

  it("offers recovery when the same file refreshes during a pending edit", () => {
    const { result, rerender } = renderHook(
      (initialLrcx) =>
        useLyricsDraft({ fileId: 12, initialLrcx, isOpen: true }),
      { initialProps: SAVED_LRCX },
    );
    act(() => {
      useLyricsStore.getState().setLrcx(DRAFT_LRCX);
    });
    rerender("[00:03.00]Refreshed");
    expect(result.current.isRecoveryDraftStale).toBe(true);
    expect(result.current.recoveryDraft?.lrcx).toBe(DRAFT_LRCX);
    expect(result.current.isReady).toBe(false);
  });

  it.each(["lrc", "lrcx"] as const)(
    "recovers only the edited %s buffer when the saved LRC changes",
    (format) => {
      const { result, rerender } = renderHook(
        (initialLrc) =>
          useLyricsDraft({ fileId: 12, initialLrc, isOpen: true }),
        { initialProps: "A" },
      );
      const state = useLyricsStore.getState;
      act(() => {
        if (format === "lrc") state().setLrc("B");
        else state().setLrcx("B");
      });
      rerender("C");
      expect(result.current.isRecoveryDraftStale).toBe(true);
      act(() => result.current.recoverDraft());
      expect(state()[format === "lrc" ? "lrcx" : "lrc"]).toBe("C");
      expect(fileChanges(state()).filter((c) => c.action !== "keep")).toEqual([
        { format, action: format === "lrc" ? "update" : "create", text: "B" },
      ]);
    },
  );

  it("uses the latest source on immediate save instead of the last parsed lyrics", () => {
    renderDraft();
    act(() => {
      useLyricsStore.getState().setLrcx(DRAFT_LRCX);
      useLyricsStore.getState().generate();
    });
    expect(useLyricsStore.getState().lrcx).toContain("Draft");
  });

  it("does not let an older queued generation replace newer raw text", () => {
    renderDraft();
    act(() => {
      useLyricsStore.getState().translations.setTextareaValue("Translated");
      useLyricsStore.getState().setLrcx(DRAFT_LRCX);
      vi.runAllTimers();
    });
    expect(loadLyricsDraft(localStorage, 12)?.lrcx).toBe(DRAFT_LRCX);
  });

  it("detects a translation when closing before generation finishes", () => {
    const { result } = renderDraft();
    expect(result.current.hasUnsavedChanges()).toBe(false);
    act(() => {
      useLyricsStore.getState().translations.setTextareaValue("Translated");
      expect(result.current.hasUnsavedChanges()).toBe(true);
    });
    expect(useLyricsStore.getState().lrcx).toContain("[tr]Translated");
  });

  it("flushes a pending edit when the editor unmounts", () => {
    const { unmount } = renderDraft();

    act(() => {
      useLyricsStore.getState().setLrc(DRAFT_LRC);
      unmount();
    });

    expect(loadLyricsDraft(localStorage, 12)).toMatchObject({
      lrc: DRAFT_LRC,
    });
  });

  it("waits for the user before recovering a stored draft", () => {
    persistLyricsDraft(
      localStorage,
      12,
      { lrc: DRAFT_LRC, lrcx: DRAFT_LRCX },
      { lrc: SAVED_LRC, lrcx: SAVED_LRCX },
    );

    const { result } = renderDraft();

    expect(result.current.isReady).toBe(false);
    expect(result.current.recoveryDraft).not.toBeNull();
    expect(useLyricsStore.getState().lrc).toBe(SAVED_LRC);

    act(() => {
      result.current.recoverDraft();
    });

    expect(result.current.isReady).toBe(true);
    expect(result.current.hasUnsavedChanges()).toBe(true);
    expect(useLyricsStore.getState().lrc).toBe(DRAFT_LRC);
  });

  it("warns for a stale draft and can discard it", () => {
    persistLyricsDraft(
      localStorage,
      12,
      { lrc: DRAFT_LRC, lrcx: DRAFT_LRCX },
      { lrc: "[00:01.00]Older", lrcx: "[00:01.00]Older" },
    );

    const { result } = renderDraft();

    expect(result.current.isRecoveryDraftStale).toBe(true);

    act(() => {
      result.current.discardRecoveryDraft();
    });

    expect(result.current.isReady).toBe(true);
    expect(loadLyricsDraft(localStorage, 12)).toBeNull();
    expect(useLyricsStore.getState().lrc).toBe(SAVED_LRC);
  });

  it("stops autosave and clears the current file draft", () => {
    const { result } = renderDraft();

    act(() => {
      useLyricsStore.getState().setLrc(DRAFT_LRC);
      result.current.stopAndClearDraft();
      vi.advanceTimersByTime(LYRICS_DRAFT_AUTOSAVE_DELAY);
    });
    expect(loadLyricsDraft(localStorage, 12)).toBeNull();
  });
  it("rebases pending text when an older save finishes", () => {
    const { result } = renderDraft();
    const state = useLyricsStore.getState;
    act(() => state().setLrc("sent"));
    const sent = state().stamp;
    act(() => {
      state().setLrc("newer");
      result.current.acknowledge(sent, { lrc: "sent" });
      result.current.flushDraft();
    });
    expect(loadLyricsDraft(localStorage, 12)).toMatchObject({
      lrc: "newer",
      baseLrc: "sent",
    });
    expect(result.current.hasUnsavedChanges()).toBe(true);
  });
});
