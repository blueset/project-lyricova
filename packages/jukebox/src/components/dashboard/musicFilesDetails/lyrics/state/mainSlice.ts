import { type StateCreator } from "zustand";
import "zustand/middleware/immer";
import { Lyrics } from "lyrics-kit/core";
import { debounce } from "lodash";
import type { LyricsState, MainSlice } from "./sliceTypes";
import { inspectSource } from "../diagnostics";

export const createMainSlice: StateCreator<
  LyricsState,
  [["zustand/immer", never], ["zustand/devtools", never]],
  [],
  MainSlice
> = (set, get, _api) => {
  let projection: LyricsState["lyrics"];
  let undo: Pick<MainSlice, "lrc" | "lrcx"> | undefined;
  let nextRow = 0;
  let parsedSource: string | undefined;
  const remember = (label: string) => {
    get().flushPendingEdits();
    const { lrc, lrcx } = get();
    undo = { lrc, lrcx };
    set({ undoLabel: label });
  };
  const initialState: Pick<MainSlice, "lrcx" | "lrc" | "setLrcx" | "setLrc"> = {
    lrcx: "",
    lrc: "",
    setLrcx: (lrcx: string) => {
      // A newer source edit supersedes any queued serialization of the old lyrics.
      debouncedGenerate.cancel();
      set(
        (state) => {
          if (state.lrcx === lrcx) return;
          state.stamp.revision++;
          state.undoLabel = undefined;
          state.lrcx = lrcx;
          state.pendingTiming = [];
        },
        false,
        "setLrcx",
      );
      debouncedParse();
    },
    setLrc: (lrc: string) =>
      set(
        (state) => {
          if (state.lrc === lrc) return;
          state.stamp.revision++;
          state.undoLabel = undefined;
          state.lrc = lrc;
        },
        false,
        "setLrc",
      ),
  };

  set(initialState, false, "initMainSlice");

  const parseImpl = () => {
    set(
      (state) => {
        const { lrcx } = state;
        state.tagging.extrapolateTags = [];
        if (parsedSource !== lrcx) {
          state.role.selectedLines = [];
          state.furigana.selectedLine = undefined;
          state.inlineTagging.cursorPosition = [0, 0];
          state.inlineTagging.dotCursorPosition = [0, 0, 0];
          state.rowIds = [];
        }
        const result = inspectSource(lrcx, "lrcx", state.stamp.revision);
        state.issues = result.issues;
        if (result.model) {
          const lyrics = Lyrics.fromJSON(result.model);
          state.lyrics = result.model;
          if (!state.rowIds.length)
            state.rowIds = lyrics.lines.map(() => String(++nextRow));
          state.parseError = result.issues.find(
            (issue) => issue.severity === "error",
          )?.message;

          // Set translation states.
          const languages = lyrics.translationLanguages;
          state.translations.languages = languages;
          if (languages.length === 0) {
            state.translations.selectedLanguage = undefined;
            state.translations.selectedLanguageIndex = 0;
            state.translations.textareaValue = "";
          } else if (languages.includes(state.translations.selectedLanguage)) {
            state.translations.selectedLanguageIndex = languages.indexOf(
              state.translations.selectedLanguage,
            );
            state.translations.textareaValue = lyrics.lines
              .map((l) =>
                l.attachments.translation(state.translations.selectedLanguage),
              )
              .join("\n");
          } else {
            state.translations.selectedLanguage = languages[0];
            state.translations.selectedLanguageIndex = 0;
            state.translations.textareaValue = lyrics.lines
              .map((l) => l.attachments.translation(languages[0]))
              .join("\n");
          }
        } else {
          state.parseError = result.issues.find(
            (issue) => issue.severity === "error",
          )?.message;
          state.lyrics = undefined;
          state.translations.languages = [];
          state.translations.selectedLanguage = undefined;
          state.translations.textareaValue = "";
        }
      },
      false,
      "parse",
    );
    projection = get().lyrics;
    parsedSource = get().lrcx;
  };
  const generateImpl = () => {
    if (get().lyrics === projection) return get().lrcx;
    set(
      (state) => {
        const { lyrics } = state;
        if (!lyrics) return;

        const lrcx = Lyrics.fromJSON(lyrics).toString();
        if (!state.pendingTiming.length) state.stamp.revision++;
        state.pendingTiming = [];
        state.undoLabel = undefined;
        state.lrcx = lrcx;
        state.issues = inspectSource(lrcx, "lrcx", state.stamp.revision).issues;
        state.parseError = state.issues.find(
          (i) => i.severity === "error",
        )?.message;
      },
      false,
      "generate",
    );
    projection = get().lyrics;
    parsedSource = get().lrcx;
    return get().lrcx;
  };

  const debouncedParse = debounce(parseImpl, 300);
  const debouncedGenerate = debounce(generateImpl, 300);

  return {
    ...initialState,
    issues: [],
    stamp: { fileId: 0, session: 0, revision: 0 },
    saved: { lrc: null, lrcx: null },
    pendingTranslations: {},
    pendingTiming: [],
    removals: [],
    rowIds: [],
    openDocument(fileId, saved) {
      debouncedParse.cancel();
      debouncedGenerate.cancel();
      undo = undefined;
      parsedSource = undefined;
      set({
        stamp: { fileId, session: get().stamp.session + 1, revision: 0 },
        saved,
        pendingTranslations: {},
        pendingTiming: [],
        removals: [],
        lrc: saved.lrc ?? "",
        lrcx: saved.lrcx ?? saved.lrc ?? "",
        undoLabel: undefined,
      });
      parseImpl();
    },
    isCurrent(stamp) {
      const current = get().stamp;
      return (
        stamp.fileId === current.fileId &&
        stamp.session === current.session &&
        stamp.revision === current.revision
      );
    },
    acceptProjection() {
      projection = get().lyrics;
    },
    commitEdit(label, mutate) {
      remember(label);
      set((state) => {
        if (!state.lyrics) throw new Error("Cannot change invalid lyrics");
        mutate(state.lyrics);
      });
      generateImpl();
      set({ undoLabel: label });
    },
    commitSource(label, format, text) {
      remember(label);
      if (format === "lrcx") get().setLrcx(text);
      else get().setLrc(text);
      get().flushPendingEdits();
      set({ undoLabel: label });
    },
    undoEdit() {
      if (!undo || !get().undoLabel) return;
      debouncedGenerate.cancel();
      debouncedParse.cancel();
      set({
        ...undo,
        undoLabel: undefined,
        stamp: { ...get().stamp, revision: get().stamp.revision + 1 },
      });
      undo = undefined;
      parseImpl();
    },
    parse() {
      debouncedParse.cancel();
      parseImpl();
    },
    generate() {
      debouncedParse.flush();
      debouncedGenerate.cancel();
      return generateImpl();
    },
    flushPendingEdits() {
      debouncedParse.flush();
      debouncedGenerate.flush();
      if (get().pendingTiming.length) generateImpl();
    },
    debouncedParse,
    debouncedGenerate,
  };
};
