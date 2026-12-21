import type {
  LyricsKitLyrics,
  LyricsKitLyricsLine,
} from "@lyricova/components/gql/schema";
import { useAppContext } from "../AppContext";
import {
  domLayout,
  LazyMotion,
  useReducedMotion,
  type Transition,
} from "framer-motion";
import * as m from "framer-motion/m";
import { useActiveLyrcsRanges } from "../../../hooks/useActiveLyricsRanges";
import { forwardRef, useCallback, useEffect, useMemo, useRef } from "react";
import type { LyricsAnimationRef } from "./components/AnimationRef.type";
import type { TimedSpanProps } from "./components/RubyLineRenderer";
import { LineRenderer } from "./components/RubyLineRenderer";
import { cn } from "@lyricova/components/utils";
import { safeDuration } from "../../../frontendUtils/safeDuration";
import { useWebAnimationController } from "../../../hooks/useWebAnimationController";
import { readPlaybackSnapshot } from "../../../hooks/useMediaClock";
import { getSelectedTranslation } from "./translation";

const TRANSITION: Transition = {
  duration: 0.2,
  ease: "easeOut",
};

/**
 * Responsive font sizes relative to the lyrics container.
 *
 * `text-7xl` (4.5rem) and `text-4xl` (2.25rem) remain the maximum sizes, while
 * the container-relative term keeps the 2:1 major/minor hierarchy at any size.
 */
const MAJOR_FONT_SIZE_CLASS =
  "text-[clamp(1.75rem,min(6cqw,12cqh),4.5rem)]";
const MINOR_FONT_SIZE_CLASS =
  "data-[minor='true']:text-[clamp(0.875rem,min(3cqw,6cqh),2.25rem)]";

/**
 * Create a timed opacity span for full-line or per-syllable focused lyrics.
 */
const TimedSpanGenerator = (full: boolean) =>
  forwardRef<LyricsAnimationRef, TimedSpanProps>(function TimedSpan(
    { startTime, endTime, children },
    ref,
  ) {
    const createAnimation = useCallback(
      (node: HTMLSpanElement) => {
        const duration = safeDuration(startTime, endTime, 0.1, { children });
        return node.animate(
          full
            ? [
              { opacity: "0.3" },
              { opacity: "1", offset: 0.1 },
              { opacity: "1" },
            ]
            : [
              { opacity: "0.3" },
              { opacity: "1", offset: 0.1 },
              { opacity: "1", offset: 0.9 },
              { opacity: "0.6", offset: 1 },
            ],
          {
            delay: startTime * 1000,
            duration: duration * 1000,
            fill: "both",
            id: `static-mask-${startTime}-${endTime}-${children}`,
          },
        );
      },
      [children, endTime, startTime],
    );
    const refCallback = useWebAnimationController(ref, createAnimation);
    return (
      <span ref={refCallback} style={{ opacity: 1 }}>
        {children}
      </span>
    );
  });

const TimedSpan = TimedSpanGenerator(true);
const TimedSpanPerSyllable = TimedSpanGenerator(false);

interface LyricsLineElementProps {
  className?: string;
  line: LyricsKitLyricsLine | null;
  start: number;
  end: number;
  idx: number;
  transLang?: string;
  animate: boolean;
}

// #region plain style

const PlainLineElement = forwardRef<LyricsAnimationRef, LyricsLineElementProps>(
  function PlainLineElement(
    { className, line, start, end, transLang, idx, animate },
    ref,
  ) {
    if (!line) return null;
    const translation = getSelectedTranslation(
      line.attachments.translations,
      transLang,
    );

    return (
      <m.div
        lang="ja"
        layout={animate}
        className={cn(
          "font-semibold leading-tight text-white/80 data-[role='1']:text-end data-[role='2']:text-center",
          MAJOR_FONT_SIZE_CLASS,
          MINOR_FONT_SIZE_CLASS,
          className,
        )}
        transition={TRANSITION}
        initial={{
          opacity: 0,
        }}
        animate={{
          opacity: 1,
        }}
        exit={{
          opacity: 0,
        }}
        data-role={line.attachments.role}
        data-minor={line.attachments.minor}
        layoutId={animate ? `${idx}` : undefined}
      >
        <LineRenderer
          line={line}
          start={start}
          end={end}
          lineContainer="div"
          timedSpan={TimedSpan}
          ref={ref}
          lineContainerProps={{
            style: { textWrap: "balance", wordBreak: "auto-phrase" },
            dir: "auto",
          }}
        />
        {translation && (
          <div lang={transLang || "zh"} className="mt-2 block text-[0.6em]">
            {translation}
          </div>
        )}
      </m.div>
    );
  },
);

// #endregion

// #region glow style

// Keyframes need to be defined globally or in a separate CSS file for Tailwind
const glowKeyframes = `
  @keyframes lyricsGlowEffect {
    from { mask-position: 0 1024px; }
    to { mask-position: 1024px 0; }
  }
`;

const GlowLineElementGenerator = (full: boolean) =>
  forwardRef<LyricsAnimationRef, LyricsLineElementProps>(
    function GlowLineElement(
      { line, start, end, transLang, idx, animate },
      ref,
    ) {
      if (!line) return null;
      const translation = getSelectedTranslation(
        line.attachments.translations,
        transLang,
      );

      const content = (
        <>
          <LineRenderer
            line={line}
            start={start}
            end={end}
            lineContainer="div"
            timedSpan={full ? TimedSpan : TimedSpanPerSyllable}
            ref={ref}
          />
          {translation && (
            <div
              className="block text-[0.6em] bg-cover bg-center bg-fixed"
              lang={transLang || "zh"}
            >
              {translation}
            </div>
          )}
        </>
      );

      return (
        <>
          {/* Inject keyframes - consider moving to global CSS */}
          <style>{glowKeyframes}</style>
          <m.div
            lang="ja"
            className={cn(
              "font-thin leading-tight text-white m-4 text-balance data-[role='1']:text-end data-[role='2']:text-center",
              MAJOR_FONT_SIZE_CLASS,
              MINOR_FONT_SIZE_CLASS,
            )}
            style={{
              fontVariationSettings: "'wght' 150, 'palt' 1",
              wordBreak: "auto-phrase",
            }}
            transition={TRANSITION}
            initial={{
              opacity: 0,
            }}
            animate={{
              opacity: 1,
            }}
            exit={{
              opacity: 0,
            }}
            data-role={line.attachments.role}
            data-minor={line.attachments.minor}
            layout={animate}
            layoutId={animate ? `${idx}` : undefined}
          >
            <div
              className="overlay absolute w-[calc(100%-32px)]"
              style={{
                filter: "blur(5px) drop-shadow(0 0 5px white)",
                maskImage: "url(/images/glowMask.png)",
                maskSize: "200%",
                maskPosition: "0% 0%",
                animation: animate
                  ? "lyricsGlowEffect 20s linear infinite alternate"
                  : undefined,
              }}
            >
              {content}
            </div>
            <div className="text relative">{content}</div>
          </m.div>
        </>
      );
    },
  );

const GlowLineElement = GlowLineElementGenerator(true);
const GlowPerSyllableLineElement = GlowLineElementGenerator(false);

// #endregion

interface Props {
  lyrics: LyricsKitLyrics;
  transLangIdx?: number;
  variant?: "plain" | "glow" | "glowPerSyllable";
}

/**
 * Render the active focused lyric lines and synchronize their span animations.
 *
 * Each newly mounted line receives the current media snapshot before subsequent
 * playback-state updates.
 */
export function FocusedLyrics({
  lyrics,
  transLangIdx,
  variant = "plain",
}: Props) {
  const { playerRef } = useAppContext();
  const reducedMotion = useReducedMotion();
  const { currentFrame, segments, playerState } = useActiveLyrcsRanges(
    lyrics.lines,
    playerRef,
  );
  // Simultaneous segments are sorted by end time, not by their line index.
  const segmentsByLine = useMemo(
    () => new Map(segments.map((segment) => [segment.lineIndex, segment])),
    [segments],
  );

  const animationRefs = useRef<(LyricsAnimationRef | null)[]>([]);
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const snapshot = readPlaybackSnapshot(player);
    animationRefs.current.forEach((animationRef) => {
      animationRef?.synchronize(snapshot);
    });
  }, [currentFrame, playerRef, playerState]);

  const lines = lyrics.lines;
  const lang = lyrics.translationLanguages[transLangIdx ?? 0];
  const LineElement =
    variant === "plain"
      ? PlainLineElement
      : variant === "glow"
        ? GlowLineElement
        : GlowPerSyllableLineElement;

  const setRef = useCallback(
    (index: number) => (ref: LyricsAnimationRef | null) => {
      if (animationRefs.current[index] === ref) return;
      animationRefs.current[index] = ref;
      const player = playerRef.current;
      if (ref && player) {
        ref.synchronize(readPlaybackSnapshot(player));
      }
    },
    [playerRef],
  );

  return (
    <LazyMotion features={domLayout} strict>
      <m.div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          position: "absolute",
          inset: "20px",
          gap: "20px",
          containerType: "size",
        }}
        layout={!reducedMotion}
      >
        {currentFrame?.data?.activeSegments.map((segment) => {
          const line = lines[segment];
          const lyricsSegment = segmentsByLine.get(segment);
          if (!line || !lyricsSegment) return null;
          return (
            <LineElement
              line={line}
              start={lyricsSegment.start}
              end={lyricsSegment.end}
              transLang={lang}
              idx={segment}
              key={segment}
              animate={!reducedMotion}
              ref={setRef(segment)}
            />
          );
        })}
      </m.div>
    </LazyMotion>
  );
}
