import {
  createContext,
  useContext,
  useMemo,
  useLayoutEffect,
  useRef,
  type RefObject,
} from "react";
import type { useWebAudio } from "@/hooks/useWebAudio";

interface TransportPosition {
  fileId: number;
  seconds: number;
  rate: number;
}
export function useEditorTransport(fileId: number) {
  return useMemo(() => {
    let position: TransportPosition | null = null;
    return {
      fileId,
      leave(next: TransportPosition) {
        if (
          next.fileId === fileId &&
          Number.isFinite(next.seconds) &&
          Number.isFinite(next.rate)
        )
          position = next;
      },
      restore(duration: number) {
        return position
          ? {
              ...position,
              seconds: Math.max(0, Math.min(position.seconds, duration)),
            }
          : null;
      },
    };
  }, [fileId]);
}
export const EditorTransport = createContext<ReturnType<
  typeof useEditorTransport
> | null>(null);

export function useMediaHandoff(ref: RefObject<HTMLMediaElement | null>) {
  const transport = useContext(EditorTransport);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !transport) return;
    let loaded = false;
    const restore = () => {
      loaded = true;
      const pos = transport.restore(el.duration);
      if (!pos) return;
      el.currentTime = pos.seconds;
      el.playbackRate = pos.rate;
    };
    if (el.readyState >= 1) restore();
    else el.addEventListener("loadedmetadata", restore, { once: true });
    return () => {
      el.removeEventListener("loadedmetadata", restore);
      if (loaded)
        transport.leave({
          fileId: transport.fileId,
          seconds: el.currentTime,
          rate: el.playbackRate,
        });
      if (!el.paused) el.pause();
    };
  }, [ref, transport]);
}

export function useAudioHandoff(player: ReturnType<typeof useWebAudio>) {
  const transport = useContext(EditorTransport);
  const latest = useRef(player);
  latest.current = player;
  const buffer = player.audioBuffer;
  useLayoutEffect(() => {
    if (!buffer || !transport) return;
    const pos = transport.restore(buffer.duration);
    if (pos) latest.current.restorePaused(pos.seconds, pos.rate);
    return () => {
      const current = latest.current;
      transport.leave({
        fileId: transport.fileId,
        seconds: current.getAudibleProgress(),
        rate: current.playerStatus.rate,
      });
    };
  }, [buffer, transport]);
}
