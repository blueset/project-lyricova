import type { StateCreator } from "zustand";
import type { LyricsState, TaggingSlice } from "./sliceTypes";
import { TAGS, TIME_TAG } from "lyrics-kit/core";
import { linearRegression } from "simple-statistics";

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
            line.position = timestamp;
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
        set(
          (state) => {
            state.lyrics?.lines.forEach((line) => {
              line.position = Math.max(0, m * line.position + b);
              if (line?.attachments?.[TIME_TAG]) {
                line.attachments[TIME_TAG].tags = line.attachments[
                  TIME_TAG
                ].tags.map((tag) => {
                  tag.timeTag = Math.max(0, m * tag.timeTag);
                  return tag;
                });
              }
              if (line?.attachments?.[TAGS]) {
                line.attachments[TAGS].values = line.attachments[
                  TAGS
                ].values.map((tag) => {
                  return tag.map((t) => Math.max(0, m * t + b));
                });
              }
            });
            state.tagging.extrapolateTags = [];
          },
          false,
          "tagging/applyExtrapolation",
        );
        get().generate();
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
