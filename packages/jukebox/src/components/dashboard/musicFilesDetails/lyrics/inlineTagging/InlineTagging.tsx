/**
 * Inline lyrics tagging.
 * Based on the design of RhythmicaLyrics.
 * RhythmicaLyrics by MIZUSHIKI, released under custom permissive license.
 * http://suwa.pupu.jp/RhythmicaLyrics.html
 */
import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { toast } from "sonner";
import { Button } from "@lyricova/components/components/ui/button";
import { Skeleton } from "@lyricova/components/components/ui/skeleton";
import { useWebAudio } from "@/hooks/useWebAudio";
import { useAnimationFrame } from "@/hooks/useAnimationFrame";
import { synchronizeGsapTimeline } from "@/hooks/useTrackwiseTimelineControl";
import { WebAudioControls } from "../WebAudioControls";
import { useLyricsStore } from "../state/editorState";
import { useLyricOperation } from "../useLyricOperation";
import { offsetOf } from "../lyricTime";
import { InlineTaggingLineMemo } from "./InlineTaggingLine";
import { populateDots } from "./InlineTaggingDots";
import { populateDotsEn } from "./InlineTaggingEnSyllables";
import { YohaneAlign } from "./YohaneAlign";
import { CustomAlign } from "./CustomAlign";
import { moveSlot, type Position } from "./slots";

const state = useLyricsStore.getState;
type Player = ReturnType<typeof useWebAudio>;

function Feedback({
  player,
  surface,
  timelines,
}: {
  player: Player;
  surface: RefObject<HTMLDivElement | null>;
  timelines: RefObject<(gsap.core.Timeline | undefined)[]>;
}) {
  const { playerStatus, audioBuffer, getAudibleProgress } = player;
  const [progress, setProgress] = useState(0);
  const last = useRef<{
    doc: ReturnType<typeof state>["lyrics"];
    frame: number;
  } | null>(null);
  useAnimationFrame(
    (frame) => {
      const { lyrics, inlineTagging } = state();
      if (!lyrics) return;
      if (
        playerStatus.state === "playing" &&
        last.current &&
        frame - last.current.frame < 1000 / 30
      )
        return;
      const time = getAudibleProgress();
      setProgress(time);
      const t = time + offsetOf(lyrics) / 1000;
      const current = inlineTagging.currentLine;
      const dirty = last.current?.doc !== lyrics;
      last.current = { doc: lyrics, frame };
      if (!dirty && t >= current.start && t < current.end) return;
      const range = {
        start: -Infinity,
        end: Infinity,
        borderIndex: -1,
        indices: [] as number[],
      };
      lyrics.lines.forEach((line, index) => {
        const marks = line.attachments.tags?.values;
        if (!marks) return;
        let start = Infinity,
          end = -Infinity;
        for (const col of marks)
          for (const n of col) {
            start = Math.min(n, start);
            end = Math.max(n, end);
          }
        if (start === Infinity) return;
        if (start <= t && t < end) range.indices.push(index);
        if (end <= t) range.borderIndex = index;
        for (const boundary of [start, end]) {
          if (boundary <= t) range.start = Math.max(range.start, boundary);
          else range.end = Math.min(range.end, boundary);
        }
      });
      inlineTagging.setCurrentLine(range);
    },
    playerStatus.state === "playing",
    playerStatus.state === "paused" ? playerStatus.progress : undefined,
  );
  useEffect(() => {
    const snapshot = {
      currentTime: getAudibleProgress() + offsetOf(state().lyrics) / 1000,
      duration: audioBuffer?.duration ?? NaN,
      playbackRate: playerStatus.rate,
      state: playerStatus.state,
    };
    timelines.current.forEach((tl) => {
      if (tl) synchronizeGsapTimeline(tl, snapshot);
    });
  }, [playerStatus, audioBuffer, getAudibleProgress, timelines]);
  if (!audioBuffer) return <Skeleton className="h-8 w-full" />;
  return (
    <div className="flex items-center">
      <WebAudioControls
        {...player}
        audioBuffer={audioBuffer}
        playbackProgress={progress}
        play={() => {
          player.play();
          surface.current?.focus();
        }}
      />
      {player.ended && <span role="status">Ended</span>}
    </div>
  );
}

const PatternButtons = memo(function PatternButtons({
  fileId,
}: {
  fileId: number;
}) {
  const auto = useLyricsStore((s) => s.inlineTagging.autoApplyIdentical);
  const { begin } = useLyricOperation();
  async function populate(english: boolean) {
    const lines = state().lyrics?.lines;
    if (!lines) return;
    const job = begin();
    try {
      const dots = english ? await populateDotsEn(lines) : populateDots(lines);
      if (job.current()) state().inlineTagging.setDots(dots);
      else if (!job.signal.aborted)
        toast.error("Lyrics changed while generating marks.");
    } catch (error) {
      if (!job.signal.aborted)
        toast.error(`Could not generate marks: ${error}`);
    }
  }
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => populate(false)}>
        Marks (ja)
      </Button>
      <Button size="sm" variant="outline" onClick={() => populate(true)}>
        Marks (en)
      </Button>
      <label>
        <input
          type="checkbox"
          checked={auto}
          onChange={(e) =>
            state().inlineTagging.setAutoApplyIdentical(e.target.checked)
          }
        />{" "}
        Auto apply to identical lines
      </label>
      <YohaneAlign fileId={fileId} />
      <CustomAlign fileId={fileId} />
    </>
  );
});

function CaptureStatus() {
  const completed = useLyricsStore(
    (s) =>
      s.inlineTagging.dotCursorPosition[0] === (s.lyrics?.lines.length ?? 0),
  );
  const hasDots = useLyricsStore(
    (s) =>
      completed &&
      s.lyrics?.lines.some((l) => l.attachments.dots?.values.some(Boolean)),
  );
  return completed ? (
    <span role="status">{hasDots ? "Complete" : "No more marks"}</span>
  ) : null;
}

export default function InlineTagging({ fileId }: { fileId: number }) {
  const player = useWebAudio(`/api/files/${fileId}/file`);
  const { playerStatus, getAudibleProgress, transportEpoch } = player;
  const playing = playerStatus.state === "playing";
  const surface = useRef<HTMLDivElement>(null);
  const statusRef = useRef(playerStatus);
  statusRef.current = playerStatus;
  const timelines = useRef<(gsap.core.Timeline | undefined)[]>([]);
  const count = useLyricsStore((s) => s.lyrics?.lines.length ?? 0);
  const session = useLyricsStore((s) => s.stamp.session);
  const [replay, setReplay] = useState(true);
  const [calibrated, setCalibrated] = useState(false);
  const [reaction, setReaction] = useState(200);
  const [estimated, setEstimated] = useState(false);
  const armed = useRef<Position | null>(null);
  const fileProgress = useCallback(
    () => getAudibleProgress() + offsetOf(state().lyrics) / 1000,
    [getAudibleProgress],
  );
  useEffect(() => {
    state().inlineTagging.populateDotsAndMarks();
  }, [session]);
  useEffect(() => {
    armed.current = null;
    const edit = state().inlineTagging;
    if (playing) {
      const pos = moveSlot(
        state().lyrics?.lines ?? [],
        edit.dotCursorPosition,
        "resolve",
      );
      if (pos !== edit.dotCursorPosition) edit.setDotCursorPosition(pos);
    } else {
      const [r, c] = edit.dotCursorPosition;
      if (r < count)
        useLyricsStore.setState((s) => {
          s.inlineTagging.cursorPosition = [r, c];
        });
      state().flushPendingEdits();
    }
    const disarm = () => {
      armed.current = null;
    };
    window.addEventListener("blur", disarm);
    return () => window.removeEventListener("blur", disarm);
  }, [playing, session, count, transportEpoch]);

  function capture(event: KeyboardEvent, edge: "down" | "up") {
    const sample = player.sampleEvent(
      event.timeStamp,
      calibrated ? reaction : 0,
    );
    if (!sample) {
      toast.error("No playback time available.");
      return;
    }
    setEstimated(sample.estimated);
    const edit = state().inlineTagging;
    const before = edit.dotCursorPosition;
    edit.recordEdge(Math.max(0, sample.seconds - (calibrated ? 0 : 0.2)), edge);
    const next = state().inlineTagging.dotCursorPosition;
    const [row, col] = next;
    armed.current =
      edge === "down" &&
      before !== next &&
      before[0] === row &&
      state().lyrics?.lines[row]?.attachments.dots?.values[col] === -1
        ? next
        : null;
  }
  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.target !== event.currentTarget ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.altKey
    )
      return;
    const { key } = event;
    const edit = state().inlineTagging;
    if (event.type === "keyup") {
      if (key !== " ") return;
      const record = playing && armed.current === edit.dotCursorPosition;
      armed.current = null;
      if (record) {
        event.preventDefault();
        capture(event, "up");
      }
      return;
    }
    if (event.metaKey || event.ctrlKey) {
      const rate = playerStatus.rate;
      const controls: Record<string, () => void> = {
        ArrowLeft: () => player.jumpByListeningSeconds(-5),
        ArrowRight: () => player.jumpByListeningSeconds(5),
        ArrowUp: () => player.setRate(rate + 0.05),
        ArrowDown: () => player.setRate(rate - 0.05),
        j: () => player.setRate(rate + 0.05),
        k: () => player.setRate(rate - 0.05),
        r: () => player.setRate(1),
        Enter: () => (playing ? player.pause() : player.play()),
      };
      if (Object.hasOwn(controls, key)) {
        event.preventDefault();
        controls[key]();
      }
      return;
    }
    if (key === " " || key === "Backspace" || key === "Delete") {
      event.preventDefault();
      if (event.repeat) return;
      armed.current = null;
      if (key === " ") {
        if (playing) capture(event, "down");
        else if (event.shiftKey) edit.setHoldDot();
        else edit.setDot();
      } else if (!playing) edit.dropDot();
      else if (key === "Delete") edit.clearTap();
      else edit.dropMark(replay ? player.seek : undefined, playerStatus.rate);
      return;
    }
    const arrows: Record<string, () => void> = {
      ArrowLeft: playing ? edit.moveDotCursorLeft : edit.moveCursorLeft,
      ArrowRight: playing ? edit.moveDotCursorRight : edit.moveCursorRight,
      ArrowUp: playing ? edit.moveDotCursorUp : edit.moveCursorUp,
      ArrowDown: playing ? edit.moveDotCursorDown : edit.moveCursorDown,
    };
    if (Object.hasOwn(arrows, key)) {
      event.preventDefault();
      armed.current = null;
      arrows[key]();
    }
  }
  return (
    <div className="flex h-full flex-col">
      <div className="sticky top-0 z-10 space-y-2 bg-background py-2 text-sm">
        <div className="flex flex-wrap items-center gap-3">
          <PatternButtons fileId={fileId} />
          <label>
            <input
              type="checkbox"
              checked={replay}
              onChange={(e) => setReplay(e.target.checked)}
            />{" "}
            Replay on undo
          </label>
          <label>
            <input
              type="checkbox"
              checked={calibrated}
              onChange={(e) => setCalibrated(e.target.checked)}
            />{" "}
            Real-time correction
          </label>
          {calibrated && (
            <label>
              <input
                className="w-16 border"
                type="number"
                min={0}
                max={1000}
                value={reaction}
                onChange={(e) =>
                  setReaction(
                    Math.min(1000, Math.max(0, Number(e.target.value))),
                  )
                }
              />{" "}
              ms
            </label>
          )}
          {estimated && <span>Estimated timing</span>}
          {playing && <CaptureStatus />}
        </div>
        <p>
          Arrows: move · Space:{" "}
          {playing ? "record" : "add dot · Shift+Space: release"} · Backspace:{" "}
          {playing ? "undo · Delete: clear tap" : "remove dot"} · Ctrl/⌘ +
          Enter: play/pause · ←/→: ±5 listening seconds · ↑/↓: speed · R: reset
        </p>
        <Feedback player={player} timelines={timelines} surface={surface} />
      </div>
      <div
        className="h-0 flex-grow overflow-auto px-4"
        ref={surface}
        tabIndex={0}
        role="region"
        aria-label="Inline tagging"
        onBlur={() => {
          armed.current = null;
        }}
        onClick={(e) => {
          if (!(e.target as Element).closest("button"))
            surface.current?.focus({ preventScroll: true });
        }}
        onKeyDown={handleKey}
        onKeyUp={handleKey}
      >
        {Array.from({ length: count }, (_, index) => (
          <InlineTaggingLineMemo
            key={index}
            index={index}
            timelinesRef={timelines}
            playerStatusRef={statusRef}
            getProgress={fileProgress}
            section={playing ? "tag" : "mark"}
          />
        ))}
      </div>
    </div>
  );
}
