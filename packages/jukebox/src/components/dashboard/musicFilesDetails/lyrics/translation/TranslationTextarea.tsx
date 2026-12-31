import { Textarea } from "@lyricova/components/components/ui/textarea";
import { useCallback } from "react";
import { useLyricsStore } from "../state/editorState";
import { useShallow } from "zustand/shallow";

export default function TranslationTextarea() {
  const rowCount = useLyricsStore((s) => s.lyrics?.lines.length ?? 0);
  const pending = useLyricsStore((s) =>
    Object.hasOwn(s.pendingTranslations, s.translations.selectedLanguage ?? ""),
  );
  const { textareaValue, setTextareaValue, selectedLanguage } = useLyricsStore(
    useShallow((state) => ({
      textareaValue: state.translations.textareaValue,
      setTextareaValue: state.translations.setTextareaValue,
      selectedLanguage: state.translations.selectedLanguage,
    })),
  );

  const handleChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      setTextareaValue(event.target.value);
    },
    [setTextareaValue],
  );

  return (
    <div>
      <div className="mb-2 text-muted-foreground text-xs uppercase">
        Translations · {textareaValue.split("\n").length} rows / {rowCount}{" "}
        lyrics
      </div>
      {pending && (
        <div role="alert">
          Unmatched text kept in draft. Edit the rows to align them.
          {textareaValue.split("\n").length > rowCount ? (
            <button
              type="button"
              onClick={() => {
                const rows = textareaValue.split("\n");
                setTextareaValue(
                  [
                    ...rows.slice(0, rowCount - 1),
                    rows.slice(rowCount - 1).join(" "),
                  ].join("\n"),
                );
              }}
            >
              Join extra rows to last line
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setTextareaValue(textareaValue, true)}
            >
              Apply and clear trailing translations
            </button>
          )}
        </div>
      )}
      <Textarea
        id="translations"
        placeholder="Translations"
        value={textareaValue}
        onChange={handleChange}
        autoResize
        className="text-sm leading-relaxed"
        lang={selectedLanguage || "zh"}
      />
    </div>
  );
}
