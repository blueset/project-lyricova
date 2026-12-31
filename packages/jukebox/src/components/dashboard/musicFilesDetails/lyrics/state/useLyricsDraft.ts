import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useLyricsStore } from "./editorState";
import {
  isLyricsContentEqual,
  isLyricsDraftStale,
  loadLyricsDraft,
  LYRICS_DRAFT_AUTOSAVE_DELAY,
  type LyricsDraftContent,
  type LyricsDraftRecord,
  persistLyricsDraft,
  removeLyricsDraft,
} from "./lyricsDraft";

interface UseLyricsDraftOptions {
  fileId: number;
  initialLrc?: string;
  initialLrcx?: string;
  isOpen: boolean;
}

function replaceEditorContent(content: LyricsDraftContent): void {
  const { setLrc, setLrcx, parse } = useLyricsStore.getState();
  setLrc(content.lrc);
  setLrcx(content.lrcx);
  parse();
}

function currentEditorContent(): LyricsDraftContent {
  useLyricsStore.getState().flushPendingEdits();
  const { lrc, lrcx } = useLyricsStore.getState();
  return { lrc, lrcx };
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
      lrcx: initialLrcx || initialLrc || "",
    }),
    [initialLrc, initialLrcx],
  );
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const activeRef = useRef(false);
  const persistingRef = useRef(false);
  const storageErrorReportedRef = useRef(false);
  const [recoveryDraft, setRecoveryDraft] = useState<LyricsDraftRecord | null>(
    null,
  );
  const [isReady, setIsReady] = useState(false);

  const hasUnsavedChanges = useCallback(
    () =>
      activeRef.current && !isLyricsContentEqual(currentEditorContent(), base),
    [base],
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

  const persistCurrentContent = useCallback(() => {
    if (!activeRef.current) return;
    persistingRef.current = true;
    try {
      persistLyricsDraft(
        window.localStorage,
        fileId,
        currentEditorContent(),
        base,
      );
    } catch (error) {
      reportStorageError("save", error);
    } finally {
      persistingRef.current = false;
    }
  }, [base, fileId, reportStorageError]);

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
    activeRef.current = false;
    clearTimer();
    setRecoveryDraft(null);
    setIsReady(false);

    if (!isOpen) {
      useLyricsStore.getState().openDocument(fileId, { lrc: null, lrcx: null });
      return;
    }

    useLyricsStore
      .getState()
      .openDocument(fileId, {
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
      (state) => ({ lrc: state.lrc, lrcx: state.lrcx }),
      () => {
        if (!activeRef.current || persistingRef.current) return;
        clearTimer();
        timerRef.current = setTimeout(() => {
          timerRef.current = undefined;
          persistCurrentContent();
        }, LYRICS_DRAFT_AUTOSAVE_DELAY);
      },
      { equalityFn: isLyricsContentEqual },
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
  }, [clearTimer, flushDraft, isOpen, isReady, persistCurrentContent]);

  const recoverDraft = useCallback(() => {
    if (!recoveryDraft) return;
    replaceEditorContent(recoveryDraft);
    setRecoveryDraft(null);
    activeRef.current = true;
    setIsReady(true);
  }, [recoveryDraft]);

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
