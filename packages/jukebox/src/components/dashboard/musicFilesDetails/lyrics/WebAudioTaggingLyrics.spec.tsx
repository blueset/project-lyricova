import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import WebAudioTaggingLyrics from "./WebAudioTaggingLyrics";
import { useLyricsStore } from "./state/editorState";

const seek = vi.fn();
vi.mock("@/hooks/useWebAudio", () => ({
  useWebAudio: () => ({
    audioBuffer: { duration: 30 },
    playerStatus: { state: "paused", progress: 0, rate: 1 },
    getProgress: () => 0,
    getAudibleProgress: () => 0,
    seek,
  }),
}));

it("does not apply the editor's five-second shortcut to a slider step", async () => {
  const user = userEvent.setup();
  render(<WebAudioTaggingLyrics fileId={1} />);
  const thumb = screen.getByRole("slider", { name: "Playback progress" });
  thumb.focus();
  await user.keyboard("{ArrowRight}");
  expect(seek).toHaveBeenCalledExactlyOnceWith(0.1);

  fireEvent.keyDown(screen.getByRole("list"), {
    code: "ArrowRight",
    key: "ArrowRight",
  });
  expect(seek).toHaveBeenLastCalledWith(5);
});

it("uses audible time for absolute seeks and ignores repeats and unfocused input", () => {
  const state = useLyricsStore.getState;
  state().openDocument(1, {
    lrc: null,
    lrcx: "[offset:500]\n[00:02.000]A\n[00:03.000]B\nuntimed",
  });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  render(<WebAudioTaggingLyrics fileId={1} />);
  fireEvent.doubleClick(screen.getByText("A", { selector: "span" }));
  expect(seek).toHaveBeenLastCalledWith(1.5);
  fireEvent.doubleClick(screen.getByText("untimed"));
  expect(seek).toHaveBeenLastCalledWith(1.5);
  const list = screen.getByRole("list");
  fireEvent.keyDown(list, { key: "Home" });
  fireEvent.keyDown(document.body, { key: " ", code: "Space" });
  fireEvent.keyDown(list, { key: " ", code: "Space" });
  fireEvent.keyDown(list, { key: " ", code: "Space", repeat: true });
  expect(state().lyrics?.lines.map((l) => l.position)).toEqual([0.5, 3, NaN]);
  state().flushPendingEdits();
});
