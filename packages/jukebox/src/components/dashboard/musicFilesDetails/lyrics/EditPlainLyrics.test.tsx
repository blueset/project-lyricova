import { act, fireEvent, render, screen } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import EditPlainLyrics from "./EditPlainLyrics";
import { useLyricsStore } from "./state/editorState";

const query = vi.hoisted(() => vi.fn());
vi.mock("@apollo/client/react", () => ({ useApolloClient: () => ({ query }) }));
it("ignores a late smart-copy response after typing", async () => {
  const result = Promise.withResolvers<unknown>();
  query.mockReturnValue(result.promise);
  useLyricsStore.getState().openDocument(1, { lrc: "A", lrcx: "[00:01.000]A" });
  render(<EditPlainLyrics />);
  fireEvent.click(screen.getByText("LRCX with Smart Furigana"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "newer" } });
  await act(async () =>
    result.resolve({ data: { transliterate: { karaoke: [] } } }),
  );
  expect(useLyricsStore.getState().lrc).toBe("newer");
});
