import { act, fireEvent, render, screen } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import InlineTagging from "./InlineTagging";
import { useLyricsStore } from "../state/editorState";

const populate = vi.hoisted(() => vi.fn());
const audio = vi.hoisted(() => ({ playing: false, time: 1, epoch: 0 }));
HTMLElement.prototype.scrollIntoView = vi.fn();
Range.prototype.getBoundingClientRect = () => new DOMRect();
vi.mock("./InlineTaggingEnSyllables", () => ({ populateDotsEn: populate }));
vi.mock("@/hooks/useWebAudio", () => ({
  useWebAudio: () => ({
    playerStatus: {
      state: audio.playing ? "playing" : "paused",
      progress: 0,
      rate: 1,
    },
    getAudibleProgress: () => audio.time,
    sampleEvent: () => ({ seconds: audio.time, estimated: false }),
    transportEpoch: audio.epoch,
  }),
}));
it("keeps the subdot on resume and cancels the armed release on seek", () => {
  const state = useLyricsStore.getState;
  state().openDocument(1, { lrc: "A", lrcx: "Empty\nAB\n[dots]2,0,-1" });
  audio.playing = true;
  const view = render(<InlineTagging fileId={1} />);
  const surface = screen.getByRole("region", { name: "Inline tagging" });
  const press = () => fireEvent.keyDown(surface, { key: " " });
  fireEvent.keyDown(screen.getByText("Marks (ja)"), { key: " " });
  expect(state().lyrics?.lines[0].attachments.tags).toBeUndefined();
  press();
  audio.playing = false;
  view.rerender(<InlineTagging fileId={1} />);
  audio.playing = true;
  view.rerender(<InlineTagging fileId={1} />);
  audio.time = 2;
  press();
  audio.epoch++;
  view.rerender(<InlineTagging fileId={1} />);
  fireEvent.keyUp(surface, { key: " " });
  expect(state().lyrics?.lines[1].attachments.tags?.values).toEqual([
    [0.8, 1.8],
  ]);
  audio.playing = false;
  view.unmount();
  state().flushPendingEdits();
});
it("cannot regenerate new source after English marks unmount", async () => {
  const result = Promise.withResolvers<number[][]>();
  populate.mockReturnValue(result.promise);
  const state = useLyricsStore.getState;
  state().openDocument(1, { lrc: "A", lrcx: null });
  const view = render(<InlineTagging fileId={1} />);
  fireEvent.click(screen.getByText("Marks (en)"));
  view.unmount();
  state().setLrcx("[00:02.00]new");
  state().parse();
  await act(async () => result.resolve([[1, -1]]));
  expect(state().lrcx).toBe("[00:02.00]new");
  state().flushPendingEdits();
});
