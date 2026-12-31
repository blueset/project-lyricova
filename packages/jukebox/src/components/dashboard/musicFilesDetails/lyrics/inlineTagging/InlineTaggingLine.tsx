import { DOTS, FURIGANA, TAGS } from "lyrics-kit/core";
import type { RefObject } from "react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { measureBoundaryWidths } from "../../../../../frontendUtils/measure";
import { TextIndexMap } from "@/frontendUtils/textIndexMap";
import { moveSlot } from "./slots";
import type { WebAudioPlayerState } from "../../../../../hooks/types";
import gsap from "gsap";
import { synchronizeGsapTimeline } from "../../../../../hooks/useTrackwiseTimelineControl";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@lyricova/components/components/ui/tooltip";
import { Button } from "@lyricova/components/components/ui/button";
import { ListChecks } from "lucide-react";
import { cn } from "@lyricova/components/utils";
import { useLyricsStore } from "../state/editorState";

function ApplyMarksToAllButton({
  index,
  lineContent,
}: {
  index: number;
  lineContent: string;
}) {
  const applyMarksToAll = useCallback(() => {
    useLyricsStore.getState().inlineTagging.applyMarksToIdenticalLines(index);
  }, [index]);
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            onClick={applyMarksToAll}
            data-row-index={index}
            className="absolute right-0 top-1/2 -translate-y-1/2 opacity-0 group-hover/inline-row:opacity-100 transition-opacity"
          >
            <ListChecks />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="left" align="end">
          <p>Apply marks to all identical lines</p>
          <p>{lineContent}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
const ApplyMarksToAllButtonMemo = memo(ApplyMarksToAllButton);

interface InlineTaggingLineProps {
  index: number;
  timelinesRef: RefObject<(gsap.core.Timeline | undefined)[]>;
  playerStatusRef: RefObject<WebAudioPlayerState>;
  getProgress: () => number;
  section: "mark" | "tag";
}

/**
 * Render one inline-tagging row and own its line-local GSAP fill timeline.
 *
 * The timeline is created only for the active row, initialized from Web Audio
 * state, and killed when the row leaves the active range or unmounts.
 */
function InlineTaggingLine({
  index,
  timelinesRef,
  playerStatusRef,
  getProgress,
  section,
}: InlineTaggingLineProps) {
  // Avoid allocating and shallow-comparing one object per row on every tap.
  const line = useLyricsStore((s) => s.lyrics?.lines[index]);
  const lineContent = line?.content ?? "";
  const furigana = line?.attachments[FURIGANA]?.attachment;
  const dots = line?.attachments[DOTS]?.values;
  const tags = line?.attachments[TAGS]?.values;
  const cursor = useLyricsStore((s) => {
    const position =
      section === "mark"
        ? s.inlineTagging.cursorPosition
        : s.inlineTagging.dotCursorPosition;
    return position[0] === index ? position : null;
  });
  const hasCursor = section === "mark" && cursor !== null;
  const hasDotCursor = section === "tag" && cursor !== null;
  const cursorIndex = cursor?.[1];
  const dotCursorIndex1 = cursorIndex;
  const dotCursorIndex2 = cursor?.[2];
  const relativeProgress = useLyricsStore((s) => {
    const { indices, borderIndex } = s.inlineTagging.currentLine;
    return indices.includes(index) || borderIndex === index
      ? 0
      : borderIndex > index
        ? -1
        : 1;
  });
  const centerRowRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<number[]>([]);

  const graphemes = useMemo(
    () => new TextIndexMap(lineContent).graphemeRanges,
    [lineContent],
  );
  const isValid = useMemo(
    () =>
      tags
        ?.flat()
        .every(
          (x, i, arr) => Number.isFinite(x) && (i === 0 || x >= arr[i - 1]),
        ) ?? true,
    [tags],
  );

  const onUpdateCursor = useCallback(
    (cursorIdx: number) => {
      const { setCursorPosition, setDotCursorPosition } =
        useLyricsStore.getState().inlineTagging;
      if (section === "mark") setCursorPosition([index, cursorIdx]);
      else
        setDotCursorPosition(
          moveSlot(
            useLyricsStore.getState().lyrics?.lines ?? [],
            [index, cursorIdx, 0],
            "resolve",
          ),
        );
    },
    [index, section],
  );

  useEffect(() => {
    const centerRow = centerRowRef.current;
    if (centerRow && lineContent) {
      let frame = 0;
      const measure = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const widths = measureBoundaryWidths(centerRow, lineContent);
          setCoords(
            Array.from(
              { length: lineContent.length },
              (_, i) => widths.get(i + 1) ?? 0,
            ),
          );
        });
      };
      const observer = new ResizeObserver(measure);
      observer.observe(centerRow);
      document.fonts?.addEventListener("loadingdone", measure);
      measure();
      return () => {
        cancelAnimationFrame(frame);
        observer.disconnect();
        document.fonts?.removeEventListener("loadingdone", measure);
      };
    }
  }, [lineContent]);
  useEffect(() => {
    if ((hasCursor || hasDotCursor) && centerRowRef.current) {
      centerRowRef.current.parentElement?.scrollIntoView({
        block: "center",
        // behavior: "smooth",
      });
    }
  }, [hasDotCursor, hasCursor]);
  useEffect(() => {
    if (!centerRowRef.current) return;
    const centerRow = centerRowRef.current;
    if (relativeProgress === 0) {
      if (timelinesRef.current?.[index]) {
        timelinesRef.current[index].kill();
      }
      const startingTags = (tags ?? []).map((x) => x?.[0] ?? null);
      if (startingTags.every((x) => x === null)) {
        timelinesRef.current[index] = undefined;
        centerRow.style.backgroundSize = "0px 100%";
        return;
      }
      const tl = gsap.timeline({ paused: true });

      let start = -1;
      startingTags.forEach((x, idx) => {
        if (x !== null) {
          const xCoord = coords?.[idx - 1] ?? 0;
          if (start === -1) {
            tl.fromTo(
              centerRow,
              { backgroundSize: "0px 100%" },
              {
                backgroundSize: `${xCoord}px 100%`,
                ease: "none",
                duration: 0,
              },
              x,
            );
          } else {
            tl.to(
              centerRow,
              {
                backgroundSize: `${xCoord}px 100%`,
                ease: "none",
                duration: x - start,
              },
              start,
            );
          }
          start = x;
        }
      });
      const progress = getProgress();
      synchronizeGsapTimeline(tl, {
        currentTime: progress,
        duration: Number.NaN,
        playbackRate: playerStatusRef.current.rate,
        state: playerStatusRef.current.state,
      });
      const timelines = timelinesRef.current;
      timelines[index] = tl;
      return () => {
        if (timelines[index] === tl) {
          timelines[index] = undefined;
        }
        tl.kill();
      };
    } else if (relativeProgress === 1) {
      centerRow.style.backgroundSize = "0px 100%";
      if (timelinesRef.current?.[index]) {
        timelinesRef.current[index].kill();
        timelinesRef.current[index] = undefined;
      }
    } else if (relativeProgress === -1) {
      centerRow.style.backgroundSize = `${coords[coords.length - 1]}px 100%`;
      if (timelinesRef.current?.[index]) {
        timelinesRef.current[index].kill();
        timelinesRef.current[index] = undefined;
      }
    }
  }, [
    relativeProgress,
    index,
    timelinesRef,
    playerStatusRef,
    getProgress,
    coords,
    tags,
  ]);

  return (
    <div className="group/inline-row relative mb-2 whitespace-nowrap text-2xl">
      {/* Furigana */}
      <div className="relative h-[1em] text-xs leading-none">
        {furigana?.map((t, idx) => (
          <span
            key={idx}
            className="absolute text-center origin-left"
            style={{
              left: coords[t.range[0] - 1] ?? 0,
              width:
                (coords[t.range[1] - 1] ?? 0) - (coords[t.range[0] - 1] ?? 0),
            }}
            ref={(el) => {
              if (el && el.clientWidth && el.scrollWidth > el.clientWidth) {
                el.style.scale = `${el.clientWidth / el.scrollWidth} 1`;
              }
            }}
          >
            {t.content}
          </span>
        ))}
      </div>
      {/* Main Content */}
      <div
        ref={centerRowRef}
        className="leading-none tracking-wider bg-no-repeat bg-blend-difference inline whitespace-pre w-fit"
        style={{
          backgroundImage: "linear-gradient(0deg, #923cbd, #923cbd)",
          backgroundSize: "0px 100%",
        }}
        dir="auto"
      >
        {graphemes.map(({ text, utf16: [idx] }) => (
          <span
            key={idx}
            onClick={() => onUpdateCursor?.(idx)}
            data-row-index={index}
          >
            {text}
          </span>
        ))}
        <span
          onClick={() => onUpdateCursor?.(lineContent.length)}
          data-row-index={index}
          className={cn(
            "inline-block w-[1em] h-[1em] relative align-baseline",
            !isValid && "before:content-['⚠️'] before:text-warning-foreground",
          )}
        ></span>
      </div>
      {/* Dots/Labels */}
      <div className="relative h-[1em] font-markers text-[0.4rem] leading-none">
        {dots?.map((x, idx) =>
          x && Number.isInteger(x) && x >= -1 && x <= 8 ? (
            <span
              key={idx}
              className="absolute"
              style={{ left: coords[idx - 1] ?? 0 }}
            >
              {x === -1 ? (
                <span
                  className={cn(
                    hasDotCursor &&
                      dotCursorIndex1 === idx &&
                      dotCursorIndex2 === 0 &&
                      "text-error-foreground",
                  )}
                >
                  □
                </span>
              ) : (
                Array(x)
                  .fill(null)
                  .map((_, i) => (
                    <span
                      key={i}
                      className={cn(
                        hasDotCursor &&
                          dotCursorIndex1 === idx &&
                          dotCursorIndex2 === i &&
                          "text-error-foreground",
                      )}
                    >
                      {i === 0 ? "◣" : "❚"}
                    </span>
                  ))
              )}
            </span>
          ) : null,
        )}
        {hasCursor && (
          <span
            style={{
              transform: `translateX(calc(${
                coords[(cursorIndex ?? 0) - 1] ?? 0
              }px - 1em))`,
            }}
            className="absolute z-10 scale-y-200 text-info-foreground origin-top-right"
          >
            ◢
          </span>
        )}
      </div>
      {/* Tags Indicator */}
      <div className="relative h-[1em] font-markers text-[0.4rem] leading-none text-success-foreground">
        {[0, ...coords].map(
          (x, idx) =>
            (tags?.[idx]?.length ?? 0) > 0 && (
              <span key={idx} className="absolute" style={{ left: x }}>
                ◣
              </span>
            ),
        )}
      </div>
      <ApplyMarksToAllButtonMemo index={index} lineContent={lineContent} />
    </div>
  );
}

export const InlineTaggingLineMemo = memo(InlineTaggingLine, (prev, next) => {
  return prev.index === next.index && prev.section === next.section;
});
