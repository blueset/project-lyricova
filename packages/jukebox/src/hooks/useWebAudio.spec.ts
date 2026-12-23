import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useWebAudio } from "./useWebAudio";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("stops playback on the first visit after the audio buffer loads", async () => {
  const source = {
    connect: vi.fn(),
    disconnect: vi.fn(),
    playbackRate: { value: 1 },
    start: vi.fn(),
    stop: vi.fn(),
  };
  let time = 10;
  vi.stubGlobal(
    "AudioContext",
    class {
      get currentTime() {
        return time;
      }
      createGain = () => ({ connect: vi.fn() });
      createBufferSource = () => source;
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
});
