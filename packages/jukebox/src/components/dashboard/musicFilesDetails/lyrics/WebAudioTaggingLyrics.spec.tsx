import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import WebAudioTaggingLyrics from "./WebAudioTaggingLyrics";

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

  fireEvent.keyDown(document.body, { code: "ArrowRight", key: "ArrowRight" });
  expect(seek).toHaveBeenLastCalledWith(5);
});
