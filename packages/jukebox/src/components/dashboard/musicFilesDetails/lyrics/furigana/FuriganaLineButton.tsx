import { Fragment, memo, useMemo, type MouseEvent } from "react";
import { CheckSquare } from "lucide-react";
import { Button } from "@lyricova/components/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@lyricova/components/components/ui/tooltip";
import { cn } from "@lyricova/components/utils";
import { useLyricsStore } from "../state/editorState";
import { useShallow } from "zustand/shallow";
import { splitAtFurigana } from "./applyFuriganaMappings";
import type { PickerTarget } from "./ReadingPicker";
import { useFuriganaLine } from "./useFuriganaLine";
import {
  doubtStyle,
  findDoubts,
  splitUnread,
  wordAround,
} from "./wordReadings";

const wordStyle = "hover:bg-accent-foreground/10 rounded";

interface FuriganaLineButtonProps {
  idx: number;
  onPick: (target: PickerTarget) => void;
}

export const FuriganaLineButton = memo(function FuriganaLineButton({
  idx,
  onPick,
}: FuriganaLineButtonProps) {
  const line = useFuriganaLine(idx);
  const { isSelected, setSelectedLine, applyIdenticalFurigana } =
    useLyricsStore(
      useShallow((state) => ({
        isSelected: state.furigana.selectedLine == idx,
        setSelectedLine: state.furigana.setSelectedLine,
        applyIdenticalFurigana: state.furigana.applyIdenticalFurigana,
      })),
    );
  const doubts = useMemo(() => line && findDoubts(line), [line]);

  function handleClick({ target }: MouseEvent) {
    setSelectedLine(idx);
    const anchor = (target as Element).closest<HTMLElement>("[data-range]");
    if (!line || !anchor) return;
    const [start, end] = anchor.dataset.range!.split(",").map(Number);
    const range = wordAround(line, [start, end]);
    onPick({ lineIndex: idx, range, anchor });
  }

  return (
    <div className="group relative">
      <button
        className={cn(
          "hover:bg-muted/50 px-3 py-2 rounded-md w-full text-left transition-colors",
          isSelected && "bg-muted",
        )}
        onClick={handleClick}
      >
        <div lang="ja" className="mr-8 min-h-12 text-3xl">
          <div
            className="flex flex-row flex-wrap items-end-safe whitespace-pre-wrap"
            dir="auto"
          >
            {line &&
              splitAtFurigana(line.content, line.labels).map(
                ({ text, furigana, range }) => {
                  const [start] = range;
                  if (furigana === undefined) {
                    return (
                      <span key={start}>
                        {splitUnread(line, range).map((part) =>
                          part.isKanji ? (
                            <span
                              key={part.range[0]}
                              data-range={part.range}
                              className={cn(wordStyle, "text-error-foreground")}
                            >
                              {part.text}
                            </span>
                          ) : (
                            part.text
                          ),
                        )}
                      </span>
                    );
                  }
                  const doubt = doubts?.get(start);
                  return (
                    <ruby
                      key={start}
                      data-range={range}
                      title={doubt?.reason}
                      className={cn(wordStyle, doubtStyle(doubt))}
                    >
                      {text}
                      <rp>(</rp>
                      <rt>{furigana}</rt>
                      <rp>)</rp>
                    </ruby>
                  );
                },
              )}
          </div>
          {!!line?.comparison.length && (
            <div className="text-sm">
              {line.comparison.map(({ range, reading, instead }) =>
                instead === undefined ? (
                  <span key={range[0]} className="text-muted-foreground">
                    {reading}
                  </span>
                ) : (
                  <Fragment key={range[0]}>
                    <del className="text-error-foreground">{reading}</del>
                    {instead && (
                      <ins className="no-underline text-success-foreground">
                        {instead}
                      </ins>
                    )}
                  </Fragment>
                ),
              )}
            </div>
          )}
        </div>
      </button>
      <div className="top-1/2 right-2 absolute opacity-0 group-hover:opacity-100 transition-opacity -translate-y-1/2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => applyIdenticalFurigana(idx)}
            >
              <CheckSquare />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Apply furigana to all identical lines</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
});
