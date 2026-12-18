import type {
  LyricsKitLyrics,
  LyricsKitLyricsLine,
} from "@lyricova/components/gql/schema";
import { useAppContext } from "../AppContext";
import { usePlainPlayerLyricsState } from "../../../hooks/usePlainPlayerLyricsState";
import { useCallback, useLayoutEffect, useRef } from "react";
import { useMediaQuery } from "../../../hooks/useMediaQuery";
import { useResizeObserver } from "../../../hooks/useResizeObserver";
import Scene, { SceneItem } from "scenejs";
import { cn } from "@lyricova/components/utils";
import {
  readPlaybackSnapshot,
  useMediaClock,
} from "../../../hooks/useMediaClock";
import type { PlaybackSnapshot } from "../../../hooks/types";

const ANIMATION_THRESHOLD = 0.25;

const characterKeyframes = {
  0: {
    "stroke-dashoffset": 700,
    "fill-opacity": 0,
  },
  0.125: {
    "stroke-dashoffset": 350,
    "fill-opacity": 0,
  },
  0.25: {
    "stroke-dashoffset": 0,
    "fill-opacity": 0.5,
    "stroke-opacity": 1,
  },
  0.275: {
    "stroke-dashoffset": 0,
    "fill-opacity": 1,
    "stroke-opacity": 0,
  },
};

export function createStrokeScene(text: SVGTextElement) {
  const scene = new Scene();
  text.querySelectorAll<SVGTSpanElement>(".char").forEach((element, index) => {
    scene.setItem(
      index,
      new SceneItem(characterKeyframes, {
        elements: [element],
        delay: 0.1 * index,
      }),
    );
  });
  return scene;
}

/**
 * Measure line wraps in a text node.
 * @author Ben Nadel
 * @source https://www.bennadel.com/blog/4310-detecting-rendered-line-breaks-in-a-text-node-in-javascript.htm
 * @license MIT License
 */
function extractLinesFromTextNode(textNode: Text) {
  if (textNode.nodeType !== 3) {
    throw new Error("Lines can only be extracted from text nodes.");
  }

  // BECAUSE SAFARI: None of the "modern" browsers seem to care about the actual
  // layout of the underlying markup. However, Safari seems to create range
  // rectangles based on the physical structure of the markup (even when it
  // makes no difference in the rendering of the text). As such, let's rewrite
  // the text content of the node to REMOVE SUPERFLUOS WHITE-SPACE. This will
  // allow Safari's .getClientRects() to work like the other modern browsers.
  textNode.textContent = textNode.textContent.trim().replace(/\s+/g, " ");

  // A Range represents a fragment of the document which contains nodes and
  // parts of text nodes. One thing that's really cool about a Range is that we
  // can access the bounding boxes that contain the contents of the Range. By
  // incrementally adding characters - from our text node - into the range, and
  // then looking at the Range's client rectangles, we can determine which
  // characters belong in which rendered line.
  const textContent = textNode.textContent;
  const range = textNode.ownerDocument.createRange();
  const lines: string[][] = [];
  let lineCharacters: string[] = [];

  // Iterate over every character in the text node.
  for (let i = 0; i < textContent.length; i++) {
    // Set the range to span from the beginning of the text node up to and
    // including the current character (offset).
    range.setStart(textNode, 0);
    range.setEnd(textNode, i + 1);

    // At this point, the Range's client rectangles will include a rectangle
    // for each visually-rendered line of text. Which means, the last
    // character in our Range (the current character in our for-loop) will be
    // the last character in the last line of text (in our Range). As such, we
    // can use the current rectangle count to determine the line of text.
    const lineIndex = range.getClientRects().length - 1;

    // If this is the first character in this line, create a new buffer for
    // this line.
    if (!lines[lineIndex]) {
      lines.push((lineCharacters = []));
    }

    // Add this character to the currently pending line of text.
    lineCharacters.push(textContent.charAt(i));
  }

  // At this point, we have an array (lines) of arrays (characters). Let's
  // collapse the character buffers down into a single text value.
  const linesText = lines.map(function operator(characters) {
    return characters.join("").trim().replace(/\s+/g, " ");
  });

  return linesText;
}

type RelayoutFn = (wrapper: HTMLElement, ratio: number) => void;
/**
 * Balance line wrapping algorithm
 * @source https://github.com/shuding/react-wrap-balancer/
 * @author Shu Ding
 * @license MIT
 */
const relayout: RelayoutFn = (wrapper, ratio = 1) => {
  const container = wrapper.parentElement;
  if (!container) return;

  const update = (width: number) => (wrapper.style.maxWidth = width + "px");

  // Reset wrapper width
  wrapper.style.maxWidth = "";

  // Get the initial container size
  const width = container.clientWidth;
  const height = container.clientHeight;

  // Synchronously do binary search and calculate the layout
  let lower: number = width / 2 - 0.25;
  let upper: number = width + 0.5;
  let middle: number;

  if (width) {
    while (lower + 1 < upper) {
      middle = Math.round((lower + upper) / 2);
      update(middle);
      if (container.clientHeight === height) {
        upper = middle;
      } else {
        lower = middle;
      }
    }

    // Update the wrapper width
    update(upper * ratio + width * (1 - ratio));
  }
};

interface LyricsLineElementProps {
  translationClassName?: string;
  line: LyricsKitLyricsLine | null;
  duration: number;
  width: number;
  onProgressorReady: (scene: Scene | null) => void;
}

/**
 * Render one measured SVG lyric line and expose its paused Scene controller.
 *
 * The scene is rebuilt when wrapping or line content changes; its parent owns
 * playback synchronization.
 */
function LyricsLineElement({
  line,
  duration,
  translationClassName,
  width,
  onProgressorReady,
}: LyricsLineElementProps) {
  const textRef = useRef<SVGTextElement>(null);
  const sizerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<SVGSVGElement>(null);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const animate = !reducedMotion && duration >= ANIMATION_THRESHOLD;

  useLayoutEffect(() => {
    if (textRef.current && sizerRef.current) {
      if (!line) return;
      const sizerSpan = sizerRef.current.querySelector("span");
      if (!sizerSpan) return;
      sizerSpan.innerText = line?.content ?? "";
      relayout(sizerSpan, 1);
      const lines = sizerSpan.firstChild
        ? extractLinesFromTextNode(sizerSpan.firstChild as Text)
        : [];
      const ownerWindow = textRef.current.ownerDocument.defaultView;
      if (!ownerWindow) return;
      const fontSize = ownerWindow.getComputedStyle(textRef.current).fontSize;
      const lineHeight = parseFloat(fontSize) * 1.2;

      // Generate segmented lyrics line
      const segmentedLines = lines
        .map(
          (line, idx) =>
            `<tspan dy="${idx === 0 ? 0 : lineHeight}" x="0">` +
            [...line]
              .map((chr) => `<tspan class="char">${chr}</tspan>`)
              .join("") +
            "</tspan>",
        )
        .join("");
      textRef.current.innerHTML = segmentedLines;

      // Resize SVG canvas to fit text
      if (canvasRef.current) {
        const size = textRef.current.getBBox();
        canvasRef.current.width.baseVal.newValueSpecifiedUnits(
          SVGLength.SVG_LENGTHTYPE_PX,
          size.width,
        );
        canvasRef.current.height.baseVal.newValueSpecifiedUnits(
          SVGLength.SVG_LENGTHTYPE_PX,
          size.height,
        );
      }

      if (!animate) return;
      const scene = createStrokeScene(textRef.current);
      onProgressorReady(scene);
      return () => {
        onProgressorReady(null);
        scene.clear();
      };
    }
  }, [animate, line, onProgressorReady, width]);

  return (
    <div>
      <div lang="ja">
        <div
          ref={sizerRef}
          className="absolute top-0 left-8 right-8 leading-none font-semibold text-7xl -z-10 opacity-0"
        >
          <span className="inline-block" />
        </div>
        <svg
          width={width}
          height="300"
          style={{ maxWidth: "100%" }}
          ref={canvasRef}
        >
          <text
            x="0"
            y="1em"
            id="svgText"
            lang="ja"
            className="font-semibold leading-[1.2] text-[4em] fill-white/80 stroke-white/80 stroke-1"
            style={{ strokeDasharray: 600, strokeDashoffset: 600 }}
            ref={textRef}
          />
        </svg>
      </div>
      {line?.attachments?.translation && (
        <div
          lang="zh"
          className={cn(
            "block text-4xl leading-tight font-semibold text-balance text-white/60",
            translationClassName,
          )}
        >
          {line.attachments.translation}
        </div>
      )}
    </div>
  );
}

interface Props {
  lyrics: LyricsKitLyrics;
}

export function synchronizeStrokeScene(
  scene: Scene,
  snapshot: PlaybackSnapshot,
  startTime: number,
  isComplete: boolean,
) {
  scene.pause();
  if (isComplete) {
    scene.setTime("100%");
    return;
  }

  scene.setPlaySpeed(snapshot.playbackRate);
  scene.setTime(snapshot.currentTime - startTime);
}

/**
 * Render stroke lyrics and synchronize the active line's Scene with playback.
 */
export function StrokeLyrics({ lyrics }: Props) {
  const { playerRef } = useAppContext();
  const { ref: measureRef, width } = useResizeObserver<HTMLDivElement>();
  const sceneRef = useRef<Scene | null>(null);
  const { currentFrame, currentFrameId, endTime } = usePlainPlayerLyricsState(
    lyrics,
    playerRef,
  );
  const startTime = currentFrame?.start ?? 0;
  const isComplete = currentFrameId >= lyrics.lines.length;

  const synchronize = useCallback(
    (snapshot: PlaybackSnapshot) => {
      if (sceneRef.current) {
        synchronizeStrokeScene(
          sceneRef.current,
          snapshot,
          startTime,
          isComplete,
        );
      }
    },
    [startTime, isComplete],
  );
  useMediaClock(playerRef, synchronize);

  const setScene = useCallback(
    (scene: Scene | null) => {
      sceneRef.current = scene;
      // A resize can rebuild the SVG while the media clock is paused.
      if (scene && playerRef.current) {
        synchronize(readPlaybackSnapshot(playerRef.current));
      }
    },
    [playerRef, synchronize],
  );

  return (
    <div className="p-8 w-full h-full flex flex-col justify-center">
      <div ref={measureRef}>
        {currentFrame && (
          <LyricsLineElement
            line={currentFrame.data}
            duration={endTime - startTime}
            width={width}
            onProgressorReady={setScene}
          />
        )}
      </div>
    </div>
  );
}
