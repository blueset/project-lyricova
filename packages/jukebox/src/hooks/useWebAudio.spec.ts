import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useWebAudio } from "./useWebAudio";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("stops playback on the first visit after the audio buffer loads", async () => {
  const makeSource = () => ({
    onended: null as (() => void) | null,
    connect: vi.fn(),
    disconnect: vi.fn(),
    playbackRate: { value: 1 },
    start: vi.fn(),
    stop: vi.fn(),
  });
  const source = makeSource();
  const replacement = makeSource();
  let current = source;
  let time = 10;
  vi.stubGlobal(
    "AudioContext",
    class {
      get currentTime() {
        return time;
      }
      createGain = () => ({ connect: vi.fn() });
      createBufferSource = () => current;
      decodeAudioData = async () => ({ duration: 30 });
    },
  );
  vi.stubGlobal("fetch", async () => new Response());

  const { result } = renderHook(() => useWebAudio("/audio"));
  expect(result.current.audioBuffer).toBeNull();
  await waitFor(() => expect(result.current.audioBuffer).not.toBeNull());
  act(() => result.current.play());
  expect(source.start).toHaveBeenCalled();
  time += 2;
  act(() => result.current.pause());
  expect(source.stop).toHaveBeenCalled();
  expect(source.disconnect).toHaveBeenCalled();
  expect(result.current.playerStatus).toMatchObject({
    state: "paused",
    progress: 2,
  });
  act(() => result.current.setRate(0.45));
  expect(result.current.playerStatus.rate).toBe(0.5);
  act(() => result.current.play());
  const stale = source.onended;
  current = replacement;
  act(() => result.current.seek(20));
  act(() => stale?.());
  expect(result.current.playerStatus.state).toBe("playing");
  expect(result.current.sampleEvent(performance.now(), 200)).toEqual({
    seconds: 20,
    estimated: true,
  });
  time += 28;
  act(() => replacement.onended?.());
  expect(result.current.playerStatus).toMatchObject({
    state: "paused",
    progress: 30,
  });
  act(() => result.current.jumpByListeningSeconds(-5));
  expect(result.current.getProgress()).toBe(27.5);
});
