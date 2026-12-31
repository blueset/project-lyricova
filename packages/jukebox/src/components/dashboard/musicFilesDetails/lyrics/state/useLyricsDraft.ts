import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useLyricsStore } from "./editorState";
import type { Stamp, SavedLyrics } from "./sliceTypes";
import { syncMarkedLine } from "../lyricTime";
import {
  isLyricsContentEqual,
  isLyricsDraftStale,
  loadLyricsDraft,
  LYRICS_DRAFT_AUTOSAVE_DELAY,
  type LyricsDraftContent,
  type LyricsDraftRecord,
  persistLyricsDraft,
  removeLyricsDraft,
  restoreTimingOrder,
} from "./lyricsDraft";

interface UseLyricsDraftOptions {
  fileId: number;
  initialLrc?: string;
  initialLrcx?: string;
  isOpen: boolean;
}

function replaceEditorContent(content: LyricsDraftContent): void {
  const { pendingTiming, timingOrder } = content;
  if (pendingTiming?.length && !timingOrder)
    throw new Error("Timing draft is missing its checkpoint row order.");
  const { setLrc, setLrcx, parse } = useLyricsStore.getState();
  setLrc(content.lrc);
  setLrcx(content.lrcx);
  parse();
  if (pendingTiming?.length && timingOrder) {
    const state = useLyricsStore.getState();
    state.inlineTagging.populateDotsAndMarks();
    state.commitEdit("recovered timing", (doc) => {
      doc.lines = restoreTimingOrder(doc.lines, timingOrder);
      for (const patch of pendingTiming) {
        const line = doc.lines[patch.row];
        if (!line)
          throw new Error("Timing draft does not match the lyric text.");
        if ("restore" in patch) {
          const { startMs, values, tt } = patch.restore;
          line.position = startMs === null ? NaN : startMs / 1000;
          if (values)
            line.attachments.tags = {
              type: "number_2d_array",
              values: values.map((col) => [...col]),
            };
          else delete line.attachments.tags;
          if (tt) line.attachments.tt = tt;
          else delete line.attachments.tt;
          continue;
        }
        if (patch.column > line.content.length)
          throw new Error("Timing draft does not match the lyric text.");
        const tags = (line.attachments.tags ??= {
          type: "number_2d_array",
          values: [],
        });
        while (tags.values.length <= patch.column) tags.values.push([]);
        const col = tags.values[patch.column];
        if (
          patch.tap > col.length ||
          (patch.fileMs === null && patch.tap !== col.length - 1)
        )
          throw new Error("Timing draft has an incomplete tap.");
        if (patch.fileMs === null) col.splice(patch.tap, 1);
        else col[patch.tap] = patch.fileMs / 1000;
        syncMarkedLine(line);
      }
    });
  }
  useLyricsStore.setState({
    pendingTranslations: content.pendingTranslations ?? {},
    pendingTiming: [],
    removals: content.removals ?? [],
  });
  for (const language of Object.keys(content.pendingTranslations ?? {})) {
    useLyricsStore.getState().translations.setSelectedLanguage(language);
  }
}

function currentEditorContent(flush = true): LyricsDraftContent {
  if (flush) useLyricsStore.getState().flushPendingEdits();
  const {
    lrc,
    lrcx,
    pendingTranslations,
    pendingTiming,
    timingCheckpointOrder,
    removals,
    saved,
    stamp,
  } = useLyricsStore.getState();
  return {
    lrc,
    lrcx,
    pendingTranslations,
    pendingTiming,
    timingOrder: pendingTiming.length ? timingCheckpointOrder() : undefined,
    removals,
    saved,
    stamp,
  };
}

export function useLyricsDraft({
  fileId,
  initialLrc,
  initialLrcx,
  isOpen,
}: UseLyricsDraftOptions) {
  const base = useMemo<LyricsDraftContent>(
    () => ({
      lrc: initialLrc ?? "",
      lrcx: initialLrcx ?? initialLrc ?? "",
    }),
    [initialLrc, initialLrcx],
  );
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const baseline = useRef(base);
  const acknowledge = useCallback(
    (stamp: Stamp, written: Partial<SavedLyrics>) => {
      const state = useLyricsStore.getState();
      if (
        state.stamp.session !== stamp.session ||
        state.stamp.fileId !== stamp.fileId
      )
        return;
      const saved = { ...state.saved, ...written };
      const old = baseline.current;
      const next = {
        lrc: saved.lrc ?? "",
        lrcx: saved.lrcx ?? saved.lrc ?? "",
      };
      baseline.current = next;
      useLyricsStore.setState({
        saved,
        removals: state.removals.some((f) => written[f] === null)
          ? state.removals.filter((f) => written[f] !== null)
          : state.removals,
      });
      if (
        (state.isCurrent(stamp) && written.lrcx === null) ||
        (state.saved.lrcx === null &&
          state.lrcx === old.lrcx &&
          saved.lrcx === null)
      ) {
        useLyricsStore.setState({ lrcx: next.lrcx });
        state.parse();
      }
      if (state.isCurrent(stamp) && written.lrc === null)
        useLyricsStore.setState({ lrc: "" });
    },
    [],
  );
  const activeRef = useRef(false);
  const persistingRef = useRef(false);
  const storageErrorReportedRef = useRef(false);
  const [recoveryDraft, setRecoveryDraft] = useState<LyricsDraftRecord | null>(
    null,
  );
  const [isReady, setIsReady] = useState(false);

  const hasUnsavedChanges = useCallback(
    () =>
      activeRef.current &&
      !isLyricsContentEqual(currentEditorContent(), baseline.current),
    [],
  );

  const reportStorageError = useCallback((action: string, error: unknown) => {
    console.error(`Unable to ${action} lyrics draft.`, error);
    if (!storageErrorReportedRef.current) {
      storageErrorReportedRef.current = true;
      toast.error(
        "Lyrics draft autosave is unavailable. Keep this page open until you save.",
      );
    }
  }, []);

  const persistCurrentContent = useCallback(
    (flush = true) => {
      if (!activeRef.current) return;
      persistingRef.current = true;
      try {
        persistLyricsDraft(
          window.localStorage,
          fileId,
          currentEditorContent(flush),
          baseline.current,
        );
      } catch (error) {
        reportStorageError("save", error);
      } finally {
        persistingRef.current = false;
      }
    },
    [fileId, reportStorageError],
  );

  const clearTimer = useCallback(() => {
    if (timerRef.current !== undefined) {
      clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
  }, []);

  const flushDraft = useCallback(() => {
    clearTimer();
    persistCurrentContent();
  }, [clearTimer, persistCurrentContent]);

  const stopAndClearDraft = useCallback(() => {
    activeRef.current = false;
    clearTimer();
    try {
      removeLyricsDraft(window.localStorage, fileId);
    } catch (error) {
      reportStorageError("remove", error);
    }
  }, [clearTimer, fileId, reportStorageError]);

  useEffect(() => {
    baseline.current = base;
    activeRef.current = false;
    clearTimer();
    setRecoveryDraft(null);
    setIsReady(false);

    if (!isOpen) {
      useLyricsStore.getState().openDocument(fileId, { lrc: null, lrcx: null });
      return;
    }

    useLyricsStore.getState().openDocument(fileId, {
      lrc: initialLrc ?? null,
      lrcx: initialLrcx ?? null,
    });

    try {
      const draft = loadLyricsDraft(window.localStorage, fileId);
      if (draft && !isLyricsContentEqual(draft, base)) {
        setRecoveryDraft(draft);
        return;
      }
    } catch (error) {
      reportStorageError("load", error);
    }

    activeRef.current = true;
    setIsReady(true);
  }, [
    base,
    clearTimer,
    fileId,
    initialLrc,
    initialLrcx,
    isOpen,
    reportStorageError,
  ]);

  useEffect(() => {
    if (!isOpen || !isReady) return;

    const unsubscribe = useLyricsStore.subscribe(
      (state) =>
        [
          state.lrc,
          state.lrcx,
          state.pendingTranslations,
          state.pendingTiming,
          state.removals,
        ] as const,
      (values) => {
        if (!activeRef.current || persistingRef.current) return;
        if (values[3].length && timerRef.current !== undefined) return;
        clearTimer();
        timerRef.current = setTimeout(() => {
          timerRef.current = undefined;
          persistCurrentContent(
            !useLyricsStore.getState().pendingTiming.length,
          );
        }, LYRICS_DRAFT_AUTOSAVE_DELAY);
      },
      { equalityFn: (a, b) => a.every((item, i) => item === b[i]) },
    );

    window.addEventListener("pagehide", flushDraft);
    window.addEventListener("beforeunload", flushDraft);

    return () => {
      unsubscribe();
      window.removeEventListener("pagehide", flushDraft);
      window.removeEventListener("beforeunload", flushDraft);
      flushDraft();
      activeRef.current = false;
    };
  }, [base, clearTimer, flushDraft, isOpen, isReady, persistCurrentContent]);

  const recoverDraft = useCallback(() => {
    if (!recoveryDraft) return;
    try {
      const { lrc, lrcx, baseLrc, baseLrcx, pendingTiming } = recoveryDraft;
      replaceEditorContent({
        ...recoveryDraft,
        lrc: lrc === baseLrc ? base.lrc : lrc,
        lrcx: lrcx === baseLrcx && !pendingTiming?.length ? base.lrcx : lrcx,
      });
    } catch (error) {
      toast.error(`Cannot restore draft: ${error}`);
      return;
    }
    setRecoveryDraft(null);
    activeRef.current = true;
    setIsReady(true);
  }, [base, recoveryDraft]);

  const discardRecoveryDraft = useCallback(() => {
    try {
      removeLyricsDraft(window.localStorage, fileId);
    } catch (error) {
      reportStorageError("remove", error);
    }
    replaceEditorContent(base);
    setRecoveryDraft(null);
    activeRef.current = true;
    setIsReady(true);
  }, [base, fileId, reportStorageError]);

  return {
    acknowledge,
    recoveryDraft,
    isRecoveryDraftStale: recoveryDraft
      ? isLyricsDraftStale(recoveryDraft, base)
      : false,
    hasUnsavedChanges,
    isReady,
    recoverDraft,
    discardRecoveryDraft,
    flushDraft,
    stopAndClearDraft,
  };
}
