import type { StateCreator } from "zustand";
import type { LyricsState, TranslationSlice } from "./sliceTypes";
import { TRANSLATION } from "lyrics-kit/core";
import { toast } from "sonner";
import { smartypantsu } from "smartypants";

export function languageToTag(
  language?: string,
): typeof TRANSLATION | `${typeof TRANSLATION}:${string}` {
  if (!language) return TRANSLATION;
  return `${TRANSLATION}:${language}`;
}

export const createTranslationSlice: StateCreator<
  LyricsState,
  [["zustand/immer", never], ["zustand/devtools", never]],
  [],
  TranslationSlice
> = (set, get, _api) => {
  return {
    translations: {
      selectedLanguageIndex: 0,
      textareaValue: "",
      languages: [],
      setSelectedLanguage(language) {
        language = language ?? "";
        set(
          (state) => {
            state.translations.selectedLanguage = language;
            if (!state.translations.languages.includes(language)) {
              state.translations.languages.push(language);
            }
            state.translations.selectedLanguageIndex =
              state.translations.languages.indexOf(language);
            if (Object.hasOwn(state.pendingTranslations, language)) {
              state.translations.textareaValue =
                state.pendingTranslations[language];
            } else if (!state.lyrics) {
              state.translations.textareaValue = "";
            } else {
              const selectedLanguage = languageToTag(language);
              state.translations.textareaValue = state.lyrics?.lines
                .map((l) => l.attachments[selectedLanguage]?.text || "")
                .join("\n");
            }
          },
          false,
          "translations/setSelectedLanguage",
        );
      },
      renameSelectedLanguage(newName) {
        const { languages, selectedLanguage } = get().translations;
        const old = selectedLanguage ?? "";
        newName = newName.trim();
        if (newName === old) return;
        if (
          /[\[\]\r\n]/.test(newName) ||
          Object.hasOwn(Object.prototype, newName)
        ) {
          toast.error("Invalid language name.");
          return;
        }
        if (
          languages.some(
            (lang) => (lang ?? "").toLowerCase() === newName.toLowerCase(),
          )
        ) {
          toast.error("That translation already exists. Choose another name.");
          return;
        }
        set(
          (state) => {
            const selectedLanguageIndex =
              state.translations.selectedLanguageIndex;
            if (
              selectedLanguageIndex < 0 ||
              selectedLanguageIndex >= state.translations.languages.length
            ) {
              return;
            }

            const selectedLanguage =
              state.translations.languages[selectedLanguageIndex];
            const selectedLanguageTag = languageToTag(selectedLanguage);
            const newLanguageTag = languageToTag(newName);
            state.translations.languages[selectedLanguageIndex] = newName;
            state.translations.selectedLanguage = newName;
            if (Object.hasOwn(state.pendingTranslations, old)) {
              state.pendingTranslations[newName] =
                state.pendingTranslations[old];
              delete state.pendingTranslations[old];
            }
            state.lyrics?.lines.forEach((line) => {
              if (line.attachments[selectedLanguageTag]) {
                line.attachments[newLanguageTag] =
                  line.attachments[selectedLanguageTag];
                delete line.attachments[selectedLanguageTag];
              }
            });
            state.debouncedGenerate();
          },
          false,
          "translations/renameSelectedLanguage",
        );
      },
      removeLanguageByIndex(index) {
        set(
          (state) => {
            if (index < 0 || index >= state.translations.languages.length) {
              return;
            }
            const language = state.translations.languages[index];
            delete state.pendingTranslations[language ?? ""];
            const languageTag = languageToTag(language);
            state.lyrics?.lines.forEach((line) => {
              if (line.attachments[languageTag]) {
                delete line.attachments[languageTag];
              }
            });
            state.translations.languages.splice(index, 1);
          },
          false,
          "translations/removeLanguageByIndex",
        );
        const state = get();
        const newLanguageToSelect =
          state.translations.languages[Math.max(0, index - 1)];
        state.translations.setSelectedLanguage(newLanguageToSelect);
        state.generate();
      },
      setTextareaValue(value, confirmed = false) {
        set(
          (state) => {
            state.translations.textareaValue = value;
            const lines = value.split("\n");
            const key = state.translations.selectedLanguage ?? "";
            if (!state.translations.languages.length)
              state.translations.languages.push(key);
            const selectedLanguage = languageToTag(
              state.translations.selectedLanguage,
            );
            const rows = state.lyrics?.lines ?? [];
            if (
              lines.length > rows.length ||
              (!confirmed &&
                rows
                  .slice(lines.length)
                  .some((line) => line.attachments[selectedLanguage]?.text))
            ) {
              state.pendingTranslations[key] = value;
              state.stamp.revision++;
              return;
            }
            delete state.pendingTranslations[key];
            state.lyrics?.lines.forEach((line, index) => {
              if (lines[index]) {
                line.attachments[selectedLanguage] = {
                  type: "plain_text",
                  text: lines[index],
                };
              } else {
                delete line.attachments[selectedLanguage];
              }
            });
            state.debouncedGenerate();
          },
          false,
          "translations/setTextareaValue",
        );
      },
      fixQuotes() {
        const t = get().translations;
        t.setTextareaValue(smartypantsu(t.textareaValue));
      },
    },
  };
};
