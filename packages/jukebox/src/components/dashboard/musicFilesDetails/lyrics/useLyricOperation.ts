import { useCallback, useEffect, useRef } from "react";
import { useLyricsStore } from "./state/editorState";

export function useLyricOperation() {
  const active = useRef<AbortController | null>(null);
  const cancel = useCallback(() => active.current?.abort(), []);
  useEffect(() => cancel, [cancel]);
  const begin = useCallback(() => {
    cancel();
    const controller = new AbortController();
    active.current = controller;
    const { stamp, lyrics } = useLyricsStore.getState();
    return {
      stamp,
      signal: controller.signal,
      current: () => {
        const state = useLyricsStore.getState();
        return (
          !controller.signal.aborted &&
          state.isCurrent(stamp) &&
          state.lyrics === lyrics
        );
      },
    };
  }, [cancel]);
  return { begin, cancel };
}
