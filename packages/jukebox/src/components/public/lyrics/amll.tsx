import type {
  LyricsKitLyrics,
  LyricsKitLyricsLine,
} from "@lyricova/components/gql/schema";
import { useCallback, useMemo, useState } from "react";
import type {
  LyricLine,
  LyricLineMouseEvent,
  LyricWord,
} from "@applemusic-like-lyrics/core";
import { useAppContext } from "../AppContext";
import dynamic from "next/dynamic";
import {
  readPlaybackSnapshot,
  useMediaClock,
} from "../../../hooks/useMediaClock";
import { buildWords } from "./ringollCanvas/wordModel";
import { getSelectedTranslation } from "./translation";

const LyricPlayer = dynamic(
  () => import("../compat/amllLyricsPlayer").then((m) => m.LyricPlayer),
  {
    ssr: false,
  },
);

interface Props {
  lyrics: LyricsKitLyrics;
  transLangIdx?: number;
}

const FALLBACK_LINE_SECONDS = 4;

function positiveDuration(seconds: number | null | undefined) {
  return seconds != null && Number.isFinite(seconds) && seconds > 0
    ? seconds
    : undefined;
}

function milliseconds(seconds: number) {
  return Math.max(0, Math.round(seconds * 1000));
}

function amllWords(
  { content, position, attachments }: LyricsKitLyricsLine,
  lineEnd: number,
): LyricWord[] {
  const tags = attachments.timeTag?.tags;
  if (!tags?.length) {
    return [
      {
        word: content,
        startTime: milliseconds(position),
        endTime: milliseconds(lineEnd),
      },
    ];
  }

  // Tags are relative to the original, possibly negative, line position.
  // Apply that offset before clipping pre-roll to the start of the media.
  const boundaries = tags.map(({ index, timeTag }) => ({
    index,
    time: position + timeTag,
  }));
  if (boundaries[0].index !== 0) {
    boundaries.unshift({ index: 0, time: position });
  }

  const words: LyricWord[] = [];
  for (const {
    utf16Range: [start, end],
    startTime,
    endTime,
  } of buildWords(boundaries, content.length, lineEnd)) {
    const segment = content.slice(start, end);
    const word = segment.trimEnd();
    const endMs = milliseconds(endTime);
    if (word) {
      words.push({ word, startTime: milliseconds(startTime), endTime: endMs });
    }
    // AMLL expects inter-word spaces as separate, instantaneous words.
    if (word.length < segment.length) {
      words.push({
        word: segment.slice(word.length),
        startTime: endMs,
        endTime: endMs,
      });
    }
  }
  return words;
}

/**
 * Adapt Lyricova lines to Apple Music-like lyric words and playback timing.
 *
 * Media-clock snapshots drive millisecond progress so seeks, stalls, rate
 * changes, and paused updates remain synchronized with the external renderer.
 */
export function AMLLyrics({ lyrics, transLangIdx }: Props) {
  const { playerRef } = useAppContext();
  const lang = lyrics.translationLanguages[transLangIdx ?? 0];
  const [playback, setPlayback] = useState(() =>
    playerRef.current ? readPlaybackSnapshot(playerRef.current) : null,
  );
  useMediaClock(playerRef, setPlayback);
  // Audio metadata can arrive after lyrics. AMLL rejects NaN and Infinity.
  const trackDuration =
    positiveDuration(playback?.duration) ?? positiveDuration(lyrics.length);

  const lyricLines = useMemo<LyricLine[]>(() => {
    return lyrics.lines.map((line, index, lines) => {
      const { position, attachments } = line;
      const duration = positiveDuration(attachments.timeTag?.duration);
      const end =
        duration != null
          ? position + duration
          : (lines[index + 1]?.position ??
            trackDuration ??
            position + FALLBACK_LINE_SECONDS);
      const lineEnd = Math.max(position, end);
      const words = amllWords(line, lineEnd);
      const startTime = milliseconds(position);
      return {
        words,
        translatedLyric:
          getSelectedTranslation(attachments.translations, lang) ?? "",
        romanLyric: "",
        startTime,
        endTime: Math.max(
          startTime,
          words.at(-1)?.endTime ?? milliseconds(lineEnd),
        ),
        isBG: attachments.minor,
        isDuet: attachments.role > 0,
      };
    });
  }, [lang, lyrics.lines, trackDuration]);

  const seekToLine = useCallback(
    (evt: LyricLineMouseEvent) => {
      playerRef.current.currentTime = evt.line.getLine().startTime / 1000;
    },
    [playerRef],
  );

  return (
    <div
      lang="ja"
      className="relative size-full overflow-hidden [--amll-lp-font-size:3em] [&_[data-amll-role=main]]:font-semibold [&_[data-amll-role=main]]:text-balance"
    >
      <LyricPlayer
        className="relative size-full overflow-hidden"
        lyricLines={lyricLines}
        currentTime={Math.floor((playback?.currentTime ?? 0) * 1000)}
        playing={playback?.state === "playing"}
        alignAnchor="top"
        alignPosition={0.1}
        onLyricLineClick={seekToLine}
      />
    </div>
  );
}
