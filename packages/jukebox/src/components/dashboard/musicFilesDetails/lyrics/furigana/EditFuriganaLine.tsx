import { Button } from "@lyricova/components/components/ui/button";
import { cn } from "@lyricova/components/utils";
import _ from "lodash";
import { X } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { useLyricsStore } from "../state/editorState";
import { splitAtFurigana } from "./applyFuriganaMappings";
import type { PickerTarget } from "./ReadingPicker";
import { useFuriganaLine } from "./useFuriganaLine";
import { doubtStyle, findDoubts, wordAround } from "./wordReadings";

interface Props {
  index: number;
  onPick: (target: PickerTarget) => void;
}

export default function EditFuriganaLine({ index, onPick }: Props) {
  const line = useFuriganaLine(index);
  const replaceFurigana = useLyricsStore(
    (state) => state.furigana.replaceFurigana,
  );
  const doubts = useMemo(() => line && findDoubts(line), [line]);
  const lineRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Offer readings for text without furigana when it is selected.
    const handleSelection = _.debounce(() => {
      const selection = document.getSelection();
      if (!selection?.rangeCount) return;
      const anchor = selection.getRangeAt(0).cloneRange();
      const { startContainer: text, endContainer, collapsed } = anchor;
      if (collapsed || text !== endContainer) return;
      if (!lineRef.current?.contains(text)) return;
      const partStart = text.parentElement?.dataset.start;
      if (partStart === undefined) return;
      const start = Number(partStart) + anchor.startOffset;
      const end = Number(partStart) + anchor.endOffset;
      onPick({ lineIndex: index, range: [start, end], anchor });
    }, 250);
    document.addEventListener("selectionchange", handleSelection);
    return () => {
      document.removeEventListener("selectionchange", handleSelection);
      handleSelection.cancel();
    };
  }, [index, onPick]);

  if (!line) return null;
  return (
    <div className="font-medium text-3xl" ref={lineRef} lang="ja" dir="auto">
      {splitAtFurigana(line.content, line.labels).map(
        ({ text, furigana, range }) => {
          const [start] = range;
          if (furigana === undefined) {
            return (
              <span key={start} data-start={start}>
                {text}
              </span>
            );
          }
          const doubt = doubts?.get(start);
          return (
            <span
              key={start}
              className="group inline-flex flex-col items-center"
            >
              <button
                type="button"
                title={doubt?.reason}
                aria-label={`Change ${text} (${furigana})`}
                aria-haspopup="dialog"
                className={cn(
                  "hover:bg-accent my-0.5 p-0.5 border border-border rounded",
                  doubtStyle(doubt),
                )}
                onClick={({ currentTarget }) =>
                  onPick({
                    lineIndex: index,
                    range: wordAround(line, range),
                    anchor: currentTarget,
                  })
                }
              >
                <ruby>
                  {text}
                  <rt className="text-xs">{furigana}</rt>
                </ruby>
              </button>
              <Button
                variant="ghost"
                size="icon"
                className="invisible group-focus-within:visible group-hover:visible w-6 h-6"
                onClick={() => replaceFurigana(index, range, [])}
                aria-label={`Remove furigana for ${text}`}
              >
                <X />
              </Button>
            </span>
          );
        },
      )}
    </div>
  );
}
