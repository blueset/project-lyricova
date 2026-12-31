import type { StateCreator } from "zustand";
import type { LyricsState, TaggingSlice } from "./sliceTypes";
import { TAGS, TIME_TAG } from "lyrics-kit/core";
import { linearRegression } from "simple-statistics";
import { retime, toMs } from "../lyricTime";

export function getExtrapolation(
  lyrics: LyricsState["lyrics"],
  tags: TaggingSlice["tagging"]["extrapolateTags"],
) {
  const points: [number, number][] = [];
  tags.forEach((target, index) => {
    const source = lyrics?.lines[index]?.position;
    if (
      source != null &&
      Number.isFinite(source) &&
      target != null &&
      Number.isFinite(target)
    ) {
      points.push([source, target]);
    }
  });

  // A single point gives slope zero. Equal source times cannot determine a slope.
  if (
    points.length < 2 ||
    points.every(([source]) => source === points[0][0]) ||
    points.every(([, target]) => target === points[0][1])
  ) {
    return;
  }

  const { m, b } = linearRegression(points);
  if (Number.isFinite(m) && m > 0 && Number.isFinite(b)) return { m, b };
}

export const createTaggingSlice: StateCreator<
  LyricsState,
  [["zustand/immer", never], ["zustand/devtools", never]],
  [],
  TaggingSlice
> = (set, get, _api) => {
  return {
    tagging: {
      cursor: 0,
      currentLine: { index: Infinity, start: Infinity, end: -Infinity },
      isInExtrapolateMode: false,
      extrapolateTags: [],
      setCursor: (cursor: number) =>
        set(
          (state) => {
            state.tagging.cursor = cursor;
          },
          false,
          "tagging/setCursor",
        ),
      setCurrentLine: (line: TaggingSlice["tagging"]["currentLine"]) =>
        set(
          (state) => {
            state.tagging.currentLine = line;
          },
          false,
          "tagging/setCurrentLine",
        ),
      setIsInExtrapolateMode: (isInExtrapolateMode: boolean) =>
        set(
          (state) => {
            state.tagging.isInExtrapolateMode = isInExtrapolateMode;
            state.tagging.extrapolateTags = [];
          },
          false,
          "tagging/setIsInExtrapolateMode",
        ),
      setTimestampAtCursor: (timestamp: number) => {
        set(
          (state) => {
            const { cursor } = state.tagging;
            const { lyrics } = state;
            if (cursor < 0) {
              return;
            }
            const line = lyrics?.lines[cursor];
            if (!line) {
              return;
            }
            if (Number.isNaN(timestamp)) {
              line.position = NaN;
              delete line.attachments[TAGS];
              delete line.attachments[TIME_TAG];
            } else if (Number.isFinite(line.position)) {
              const delta = toMs(timestamp) - toMs(line.position);
              lyrics.lines[cursor] = retime(line, (ms) => ms + delta);
            } else line.position = timestamp;
          },
          false,
          "tagging/setTimestampAtCursor",
        );
        get().debouncedGenerate();
      },
      setExtrapolateTagsAtCursor: (value: number | null) => {
        set(
          (state) => {
            const { cursor, extrapolateTags, isInExtrapolateMode } =
              state.tagging;
            if (
              !isInExtrapolateMode ||
              !Number.isFinite(state.lyrics?.lines[cursor]?.position)
            ) {
              return;
            }
            extrapolateTags[cursor] = Number.isFinite(value) ? value : null;
          },
          false,
          "tagging/setExtrapolateTagsAtCursor",
        );
      },
      applyExtrapolation: () => {
        const { lyrics, tagging } = get();
        const result = getExtrapolation(lyrics, tagging.extrapolateTags);
        if (!result) return;
        const { m, b } = result;
        get().commitEdit("timing correction", (doc) => {
          doc.lines = doc.lines.map((line) =>
            retime(line, (ms) => Math.max(0, m * ms + b * 1000)),
          );
        });
        set((state) => {
          state.tagging.extrapolateTags = [];
        });
      },
      reset: () =>
        set(
          (state) => {
            state.tagging.cursor = 0;
            state.tagging.currentLine = {
              index: Infinity,
              start: Infinity,
              end: -Infinity,
            };
            state.tagging.isInExtrapolateMode = false;
            state.tagging.extrapolateTags = [];
          },
          false,
          "tagging/reset",
        ),
    },
  };
};
