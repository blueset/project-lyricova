import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import LyricsEditDialog from "./LyricsEditDialog";
import { useLyricsStore } from "./lyrics/state/editorState";
import { loadLyricsDraft } from "./lyrics/state/lyricsDraft";

const mutate = vi.hoisted(() => vi.fn());
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ mutate }),
  useQuery: () => ({}),
}));
vi.mock("./lyrics/WebVTTPreview", () => ({ default: () => null }));
afterEach(() => {
  cleanup();
  mutate.mockReset();
  localStorage.clear();
});
function setup(initialLrcx?: string) {
  const close = vi.fn();
  mutate.mockResolvedValue({ data: { writeLyrics: true } });
  const props = {
    fileId: 12,
    initialLrc: "Old",
    initialLrcx,
    duration: 30,
    isOpen: true,
    refresh: vi.fn(),
    toggleOpen: close,
  };
  const view = render(<LyricsEditDialog {...props} />);
  return {
    close,
    changeFile: (fileId: number) =>
      view.rerender(<LyricsEditDialog {...props} fileId={fileId} />),
  };
}
const save = () =>
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
const state = useLyricsStore.getState;
it("only writes plain LRC when the rich text is a fallback", async () => {
  const { close } = setup();
  act(() => state().setLrc("New"));
  save();
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(mutate.mock.calls.map(([v]) => v.variables)).toEqual([
    { fileId: 12, ext: "lrc", lyrics: "New" },
  ]);
});
it("updates an existing LRCX even when the result equals LRC", async () => {
  setup("Other");
  act(() => state().setLrcx("Old"));
  save();
  await waitFor(() =>
    expect(mutate.mock.calls.map(([v]) => v.variables.ext)).toEqual(["lrcx"]),
  );
});
it("does not submit a malformed range", async () => {
  setup("Other");
  act(() => {
    state().setLrcx("[00:01.000]A\n[00:01.000][fu]<a,1,1>");
    state().flushPendingEdits();
  });
  save();
  expect(mutate).not.toHaveBeenCalled();
  expect(await screen.findByRole("alert")).toHaveTextContent(/range/i);
});
it("retains input typed after Save", async () => {
  const { close } = setup();
  const pending = Promise.withResolvers<unknown>();
  mutate.mockReturnValueOnce(pending.promise);
  act(() => state().setLrc("sent"));
  save();
  act(() => state().setLrc("newer"));
  await act(async () => pending.resolve({ data: { writeLyrics: true } }));
  expect(close).not.toHaveBeenCalled();
  expect(loadLyricsDraft(localStorage, 12)?.lrc).toBe("newer");
});
it("does not acknowledge a previous visit to the same file", async () => {
  const { close, changeFile } = setup();
  const pending = Promise.withResolvers<unknown>();
  mutate.mockReturnValueOnce(pending.promise);
  act(() => state().setLrc("sent"));
  save();
  changeFile(13);
  changeFile(12);
  fireEvent.click(await screen.findByText("Recover draft"));
  act(() => state().setLrc("newer A"));
  await act(async () => pending.resolve({ data: { writeLyrics: true } }));
  expect(close).not.toHaveBeenCalled();
  expect(state().lrc).toBe("newer A");
});
it("retries the failed format only", async () => {
  const { close } = setup("Rich");
  mutate
    .mockResolvedValueOnce({ data: { writeLyrics: true } })
    .mockResolvedValueOnce({ data: { writeLyrics: false } });
  act(() => {
    state().setLrc("New");
    state().setLrcx("Richer");
  });
  save();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled(),
  );
  save();
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(mutate.mock.calls.map(([v]) => v.variables.ext)).toEqual([
    "lrc",
    "lrcx",
    "lrcx",
  ]);
});
