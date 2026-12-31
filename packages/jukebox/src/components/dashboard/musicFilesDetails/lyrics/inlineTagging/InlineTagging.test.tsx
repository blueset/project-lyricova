import { act, fireEvent, render, screen } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import InlineTagging from "./InlineTagging";
import { useLyricsStore } from "../state/editorState";

const populate = vi.hoisted(() => vi.fn());
HTMLElement.prototype.scrollIntoView = vi.fn();
Range.prototype.getBoundingClientRect = () => new DOMRect();
vi.mock("./InlineTaggingEnSyllables", () => ({ populateDotsEn: populate }));
vi.mock("@/hooks/useWebAudio", () => ({
  useWebAudio: () => ({
    playerStatus: { state: "paused", progress: 0, rate: 1 },
    getAudibleProgress: () => 0,
  }),
}));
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
