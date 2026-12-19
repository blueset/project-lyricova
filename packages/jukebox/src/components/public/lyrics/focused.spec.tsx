import { render } from "@testing-library/react";
import type { LyricsKitLyricsLine } from "@lyricova/components/gql/schema";
import { useImperativeHandle, type Ref } from "react";
import { expect, it, vi } from "vitest";
import type { PlaybackAnimationController } from "../../../hooks/types";
import { AppContext } from "../AppContext";
import { FocusedLyrics } from "./focused";

const synchronize = vi.fn();
vi.mock("../../../hooks/useWebAnimationController", () => ({
  useWebAnimationController(ref: Ref<PlaybackAnimationController>) {
    useImperativeHandle(ref, () => ({ synchronize }));
  },
}));

function line(content: string, duration: number): LyricsKitLyricsLine {
  return {
    content,
    position: 16,
    attachments: {
      role: 0,
      minor: false,
      translations: {},
      translation: null,
      furigana: null,
      romaji: null,
      timeTag: {
        duration,
        tags: [
          { index: 0, timeTag: 0 },
          { index: content.length, timeTag: duration },
        ],
      },
    },
  };
}

it("keeps a longer focused line playing after a simultaneous short line ends", () => {
  const audio = document.createElement("audio");
  Object.defineProperties(audio, {
    paused: { value: false },
    readyState: { value: HTMLMediaElement.HAVE_ENOUGH_DATA },
    duration: { value: 30 },
  });
  audio.currentTime = 18.5;
  const { container } = render(
    <AppContext playerRef={{ current: audio }}>
      <FocusedLyrics
        lyrics={{
          lines: [line("Long", 5), line("Short", 2)],
          length: 30,
          translationLanguages: [],
          quality: null,
        }}
      />
    </AppContext>,
  );

  expect(container.textContent).toBe("Long");
  expect(synchronize).toHaveBeenLastCalledWith(
    expect.objectContaining({ currentTime: 2.5, state: "playing" }),
  );
});
