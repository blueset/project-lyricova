import { type StateCreator } from "zustand";
import "zustand/middleware/immer";
import { Lyrics } from "lyrics-kit/core";
import { debounce } from "lodash";
import type { LyricsState, MainSlice } from "./sliceTypes";

export const createMainSlice: StateCreator<
  LyricsState,
  [["zustand/immer", never], ["zustand/devtools", never]],
  [],
  MainSlice
> = (set, get, _api) => {
  const initialState: Pick<MainSlice, "lrcx" | "lrc" | "setLrcx" | "setLrc"> = {
    lrcx: "",
    lrc: "",
    setLrcx: (lrcx: string) => {
      // A newer source edit supersedes any queued serialization of the old lyrics.
      debouncedGenerate.cancel();
      set(
        (state) => {
          state.lrcx = lrcx;
        },
        false,
        "setLrcx",
      );
      debouncedParse();
    },
    setLrc: (lrc: string) =>
      set(
        (state) => {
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
        const { lrcx, lrc } = state;
        state.tagging.extrapolateTags = [];
        try {
          const lyrics = new Lyrics(lrcx || lrc);
          state.lyrics = lyrics.toJSON();
          state.parseError = undefined;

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
        } catch (error) {
          state.parseError = (error as Error).message;
          state.lyrics = undefined;
          state.translations.selectedLanguage = undefined;
          state.translations.textareaValue = "";
        }
      },
      false,
      "parse",
    );
  };
  const generateImpl = () => {
    // update timetags
    get().inlineTagging.updateTimeTags();

    set(
      (state) => {
        const { lyrics } = state;
        if (!lyrics) return;

        const lrcx = Lyrics.fromJSON(lyrics).toString();
        state.lrcx = lrcx;
      },
      false,
      "generate",
    );
    return get().lrcx;
  };

  const debouncedParse = debounce(parseImpl, 300);
  const debouncedGenerate = debounce(generateImpl, 300);

  return {
    ...initialState,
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
    },
    debouncedParse,
    debouncedGenerate,
  };
};
