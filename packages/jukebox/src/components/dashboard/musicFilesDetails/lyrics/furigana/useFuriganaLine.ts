import { FURIGANA } from "lyrics-kit/core";
import { useMemo } from "react";
import { useShallow } from "zustand/shallow";
import { useLyricsStore } from "../state/editorState";
import type { FuriganaLine } from "./wordReadings";

const none: never[] = [];

/** A line with its furigana and what is known about its words. */
export function useFuriganaLine(index: number): FuriganaLine | undefined {
  const { line, words, comparison } = useLyricsStore(
    useShallow((state) => ({
      line: state.lyrics?.lines[index],
      words: state.furigana.words[index] ?? none,
      comparison: state.furigana.romajiMatching[index] ?? none,
    })),
  );
  return useMemo(
    () =>
      line && {
        content: line.content,
        labels: line.attachments[FURIGANA]?.attachment ?? none,
        words,
        comparison,
      },
    [line, words, comparison],
  );
}
