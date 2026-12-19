import type { LyricPlayerProps } from "@applemusic-like-lyrics/react";
import type {
  LyricsKitLyrics,
  LyricsKitLyricsLine,
} from "@lyricova/components/gql/schema";
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppContext } from "../AppContext";
import { AMLLyrics } from "./amll";

const player = vi.hoisted(() =>
  vi.fn<(props: LyricPlayerProps) => null>(() => null),
);
vi.mock("next/dynamic", () => ({ default: () => player }));

function line(position: number, content: string): LyricsKitLyricsLine {
  return {
    position,
    content,
    attachments: {
      role: 0,
      minor: false,
      translations: {},
      translation: null,
      timeTag: null,
      furigana: null,
      romaji: null,
    },
  };
}

function mount(lines: LyricsKitLyricsLine[], length: number | null = null) {
  const audio = document.createElement("audio");
  const lyrics: LyricsKitLyrics = {
    lines,
    length,
    quality: null,
    translationLanguages: [],
  };
  render(
    <AppContext playerRef={{ current: audio }}>
      <AMLLyrics lyrics={lyrics} />
    </AppContext>,
  );
  return audio;
}

function props() {
  return player.mock.lastCall![0];
}

describe("AMLL timing", () => {
  it("bounds the last line before metadata and updates it without rebuilding on seeks", () => {
    const audio = mount([line(9, "Last line")], 12);
    expect(props().lyricLines?.[0].endTime).toBe(12000);

    Object.defineProperty(audio, "duration", { value: 15.5 });
    fireEvent.durationChange(audio);
    const lines = props().lyricLines;
    expect(lines?.[0].words[0].endTime).toBe(15500);

    audio.currentTime = 10.25;
    fireEvent.seeked(audio);
    expect(props().currentTime).toBe(10250);
    expect(props().lyricLines).toBe(lines);
  });

  it.each([null, 0])(
    "bounds the last line for unbounded media with lyrics length %s",
    (length) => {
      const audio = mount([line(12, "Last line")], length);
      Object.defineProperty(audio, "duration", { value: Infinity });
      fireEvent.durationChange(audio);
      const last = props().lyricLines![0];
      expect(Number.isFinite(last.endTime)).toBe(true);
      expect(last.endTime).toBeGreaterThan(last.startTime);
      expect(last.words[0].endTime).toBe(last.endTime);
    },
  );

  it("clips pre-roll after applying the offset and keeps backward tags monotonic", () => {
    const first = line(-0.25, "abcd");
    first.attachments.timeTag = {
      duration: 2,
      tags: [
        { index: 1, timeTag: 1 },
        { index: 2, timeTag: 0.5 },
        { index: 3, timeTag: 1.5 },
      ],
    };
    mount([first, line(3, "Next")]);
    expect(props().lyricLines?.[0]).toMatchObject({
      startTime: 0,
      endTime: 1750,
      words: [
        { word: "a", startTime: 0, endTime: 750 },
        { word: "b", startTime: 750, endTime: 750 },
        { word: "c", startTime: 750, endTime: 1250 },
        { word: "d", startTime: 1250, endTime: 1750 },
      ],
    });
  });

  it("ends the last timed word at the next line without adding the start twice", () => {
    const first = line(8, "One two");
    first.attachments.timeTag = {
      duration: null,
      tags: [{ index: 4, timeTag: 1.25 }],
    };
    mount([first, line(11, "Next")], 15);
    expect(props().lyricLines?.[0].words).toEqual([
      { word: "One", startTime: 8000, endTime: 9250 },
      { word: " ", startTime: 9250, endTime: 9250 },
      { word: "two", startTime: 9250, endTime: 11000 },
    ]);
  });
});
