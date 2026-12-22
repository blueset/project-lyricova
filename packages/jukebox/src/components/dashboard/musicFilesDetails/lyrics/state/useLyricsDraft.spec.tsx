import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLyricsStore } from "./editorState";
import {
  loadLyricsDraft,
  LYRICS_DRAFT_AUTOSAVE_DELAY,
  persistLyricsDraft,
} from "./lyricsDraft";
import { useLyricsDraft } from "./useLyricsDraft";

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
});
