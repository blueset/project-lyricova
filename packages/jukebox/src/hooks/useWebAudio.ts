import { useMemo, useState, useEffect, useRef, useCallback } from "react";
import type { WebAudioPlayerState } from "./types";
import {
  jumpTarget,
  outputContextTimeAtPerformanceTime,
  playbackProgressAtContextTime,
  type WebAudioPlaybackSegment,
} from "./webAudioPresentationClock";

let globalAudioContext: AudioContext | undefined = undefined;
let globalAudioGain: GainNode | undefined = undefined;

let cachedWebAudioBuffer: {
  [mediaUrl: string]: AudioBuffer;
} = {};

function closeActivePlaybackSegment(
  segments: WebAudioPlaybackSegment[],
  contextTime: number,
) {
  const segment = segments.at(-1);
  if (!segment || segment.endContextTime !== undefined) return;
  segment.endContextTime = Math.max(segment.contextTime, contextTime);
}

/**
 * Manage audio playback with Web Audio API.
 *
 * Based on the work of PaletteWork Editor.
 *
 * PaletteWorks Editor (https://github.com/mkpoli/paletteworks-editor)
 * Copyright (c) mkpoli licensed under MIT License
 */
export function useWebAudio(mediaUrl: string) {
  // Mount-scope variables
  const [audioContext, audioGain] = useMemo(() => {
    if (!globalAudioContext || !globalAudioGain) {
      const audioContext = new AudioContext();
      const audioGain = audioContext.createGain();
      audioGain.connect(audioContext.destination);
      globalAudioContext = audioContext;
      globalAudioGain = audioGain;
      cachedWebAudioBuffer = {};
      // console.log("update globalAudioContext: %o, globalAudioGain: %o, cachedWebAudioBuffer: %o", globalAudioContext, globalAudioGain, cachedWebAudioBuffer);
    }
    // console.log("globalAudioContext: %o, globalAudioGain: %o, cachedWebAudioBuffer: %o", globalAudioContext, globalAudioGain, cachedWebAudioBuffer);
    return [globalAudioContext, globalAudioGain];
  }, []);

  // File-scope variables
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(
    cachedWebAudioBuffer[mediaUrl] ?? null,
  );
  useEffect(() => {
    let active = true;
    (window.requestIdleCallback ?? window.setTimeout)(load);
    return () => {
      active = false;
      stopSource();
    };

    async function load() {
      if (!active) return;
      playbackSegmentsRef.current = [];
      setPlayerStatus((ps) => {
        if (ps.state === "playing" && ps.bufferSource) {
          ps.bufferSource?.stop();
          ps.bufferSource?.disconnect();
          return { state: "paused", rate: 1, progress: 0 };
        }
        return ps;
      });
      // console.log(cachedWebAudioBuffer);
      if (!cachedWebAudioBuffer[mediaUrl]) {
        if (!active) return;
        const response = await fetch(mediaUrl);
        if (!active) return;
        const arrayBuffer = await response.arrayBuffer();
        if (!active) return;
        cachedWebAudioBuffer[mediaUrl] =
          await audioContext.decodeAudioData(arrayBuffer);
      }
      if (!active) return;
      setAudioBuffer(cachedWebAudioBuffer[mediaUrl]);
    }
  }, [mediaUrl, audioContext, setAudioBuffer, audioGain]);

  // Session-scope variables
  const [playerStatus, setPlayerStatus] = useState<WebAudioPlayerState>({
    rate: 1,
    state: "paused",
    progress: 0,
  });
  const playerStatusRef = useRef<WebAudioPlayerState>(playerStatus);
  playerStatusRef.current = playerStatus;
  const bufferSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const playbackSegmentsRef = useRef<WebAudioPlaybackSegment[]>([]);
  const [transportEpoch, bumpEpoch] = useState(0);
  function stopSource() {
    const source = bufferSourceRef.current;
    bufferSourceRef.current = null;
    if (source) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
  }

  const getBufferSource = useCallback(() => {
    const bufferSource = audioContext.createBufferSource();
    const playerStatus = playerStatusRef.current;
    bufferSource.buffer = audioBuffer;
    bufferSource.connect(audioGain);
    bufferSource.playbackRate.value = playerStatus.rate;
    bufferSourceRef.current = bufferSource;
    bufferSource.onended = () => {
      if (bufferSourceRef.current !== bufferSource || !audioBuffer) return;
      bufferSourceRef.current = null;
      bufferSource.disconnect();
      const segments = playbackSegmentsRef.current;
      const last = segments.at(-1);
      if (last)
        closeActivePlaybackSegment(
          segments,
          last.contextTime + (audioBuffer.duration - last.progress) / last.rate,
        );
      bumpEpoch((n) => n + 1);
      setPlayerStatus({
        state: "paused",
        rate: playerStatusRef.current.rate,
        progress: audioBuffer.duration,
      });
    };
    return bufferSource;
  }, [audioContext, audioBuffer, audioGain]);

  const play = useCallback(() => {
    if (!audioContext || !audioBuffer) return;
    const playerStatus = playerStatusRef.current;
    if (playerStatus.state === "playing") return;
    const currentTime = audioContext.currentTime;
    const progress =
      playerStatus.progress >= audioBuffer.duration ? 0 : playerStatus.progress;
    const startingOffset = currentTime - progress / playerStatus.rate;
    const bufferSource = getBufferSource();
    bufferSource.start(currentTime, progress);
    playbackSegmentsRef.current = [
      {
        contextTime: currentTime,
        progress,
        rate: playerStatus.rate,
      },
    ];
    setPlayerStatus({
      state: "playing",
      rate: playerStatus.rate,
      startingOffset,
      bufferSource,
    });
  }, [audioContext, audioBuffer, getBufferSource]);

  const pause = useCallback(() => {
    if (!audioContext) return;
    const playerStatus = playerStatusRef.current;
    if (playerStatus.state === "paused") return;
    const currentTime = audioContext.currentTime;
    const progress = Math.min(
      audioBuffer?.duration ?? Infinity,
      (currentTime - playerStatus.startingOffset) * playerStatus.rate,
    );
    closeActivePlaybackSegment(playbackSegmentsRef.current, currentTime);
    stopSource();
    bumpEpoch((n) => n + 1);
    setPlayerStatus({ state: "paused", rate: playerStatus.rate, progress });
  }, [audioContext, audioBuffer]);

  const seek = useCallback(
    (progress: number) => {
      if (!audioContext) return;
      if (!audioBuffer) return;
      if (!Number.isFinite(progress)) {
        console.error("Invalid Web Audio seek target", progress);
        return;
      }
      bumpEpoch((n) => n + 1);
      progress = Math.max(0, Math.min(progress, audioBuffer.duration));
      const currentTime = audioContext.currentTime;
      const playerStatus = playerStatusRef.current;
      if (playerStatus.state === "playing") {
        stopSource();
        const bufferSource = getBufferSource();
        bufferSource.start(currentTime, progress);
        closeActivePlaybackSegment(playbackSegmentsRef.current, currentTime);
        playbackSegmentsRef.current = [
          {
            contextTime: currentTime,
            progress,
            rate: playerStatus.rate,
          },
        ];
        setPlayerStatus({
          state: "playing",
          rate: playerStatus.rate,
          startingOffset: currentTime - progress / playerStatus.rate,
          bufferSource,
        });
      } else {
        setPlayerStatus({ state: "paused", rate: playerStatus.rate, progress });
      }
    },
    [audioBuffer, audioContext, getBufferSource],
  );

  const setRate = useCallback(
    (rate: number) => {
      if (!audioContext) return;
      if (!Number.isFinite(rate)) {
        console.error("Invalid playback rate", rate);
        return;
      }
      rate = Math.min(2, Math.max(0.5, Math.round(rate * 20) / 20));
      const currentTime = audioContext.currentTime;
      const playerStatus = playerStatusRef.current;
      if (playerStatus.state === "playing") {
        playerStatus.bufferSource.playbackRate.value = rate;
        const progress =
          (currentTime - playerStatus.startingOffset) * playerStatus.rate;
        closeActivePlaybackSegment(playbackSegmentsRef.current, currentTime);
        playbackSegmentsRef.current.push({
          contextTime: currentTime,
          progress,
          rate,
        });
        setPlayerStatus((ps) => {
          if (ps.state !== "playing") return ps;
          return {
            state: "playing",
            rate,
            startingOffset: currentTime - progress / rate,
            bufferSource: ps.bufferSource,
          };
        });
      } else {
        setPlayerStatus({
          state: "paused",
          rate,
          progress: playerStatus.progress,
        });
      }
    },
    [audioContext],
  );

  const getProgress = useCallback(() => {
    const playerStatus = playerStatusRef.current;
    if (playerStatus.state === "paused") return playerStatus.progress;
    if (!audioContext) return 0;
    const currentTime = audioContext.currentTime;
    return Math.max(
      0,
      Math.min(
        audioBuffer?.duration ?? Infinity,
        (currentTime - playerStatus.startingOffset) * playerStatus.rate,
      ),
    );
  }, [audioContext, audioBuffer]);

  const sampleEvent = useCallback(
    (eventPerformanceTime: number, reactionMs = 0) => {
      const playerStatus = playerStatusRef.current;
      if (!Number.isFinite(reactionMs) || reactionMs < 0) return null;
      if (playerStatus.state === "paused")
        return { seconds: playerStatus.progress, estimated: false };

      const getOutputTimestamp = audioContext.getOutputTimestamp;
      const now = performance.now();
      const hasCompatibleEventTimestamp =
        typeof eventPerformanceTime === "number" &&
        Number.isFinite(eventPerformanceTime) &&
        Math.abs(eventPerformanceTime - now) < 60_000;
      const performanceTime = hasCompatibleEventTimestamp
        ? eventPerformanceTime
        : now;

      let context: number | null = null;
      if (typeof getOutputTimestamp === "function") {
        try {
          context = outputContextTimeAtPerformanceTime(
            getOutputTimestamp.call(audioContext),
            performanceTime,
          );
        } catch (error) {
          if (!(error instanceof DOMException)) throw error;
        }
      }
      // Segment history starts afresh on each seek; compensation cannot cross it.
      const progress = playbackProgressAtContextTime(
        playbackSegmentsRef.current,
        (context ?? audioContext.currentTime + (performanceTime - now) / 1000) -
          reactionMs / 1000,
      );
      if (progress === null || !Number.isFinite(progress)) return null;
      return {
        seconds: Math.max(
          0,
          Math.min(progress, audioBuffer?.duration ?? Infinity),
        ),
        estimated: context === null || !hasCompatibleEventTimestamp,
      };
    },
    [audioBuffer?.duration, audioContext],
  );
  const getAudibleProgress = useCallback(
    (eventMs = performance.now()) =>
      sampleEvent(eventMs)?.seconds ?? getProgress(),
    [sampleEvent, getProgress],
  );
  const jumpByListeningSeconds = useCallback(
    (delta: number) => {
      if (audioBuffer)
        seek(
          jumpTarget(
            getProgress(),
            delta,
            playerStatusRef.current.rate,
            audioBuffer.duration,
          ),
        );
    },
    [getProgress, seek, audioBuffer],
  );

  return {
    restorePaused(seconds: number, rate: number) {
      if (!audioBuffer || playerStatusRef.current.state !== "paused") return;
      setPlayerStatus({
        state: "paused",
        progress: Math.max(0, Math.min(seconds, audioBuffer.duration)),
        rate: Math.max(0.5, Math.min(rate, 2)),
      });
    },
    sampleEvent,
    jumpByListeningSeconds,
    transportEpoch,
    ended:
      playerStatus.state === "paused" &&
      playerStatus.progress === audioBuffer?.duration,
    playerStatus,
    play,
    pause,
    seek,
    setRate,
    getProgress,
    getAudibleProgress,
    audioContext,
    audioBuffer,
  };
}
