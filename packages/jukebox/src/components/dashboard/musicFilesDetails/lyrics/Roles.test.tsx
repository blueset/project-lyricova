import { render, screen, fireEvent, act } from "@testing-library/react";
import { it, expect } from "vitest";
import Roles from "./Roles";
import { useLyricsStore } from "./state/editorState";
it("labels explicit major correctly and clears uncertain bulk targets after insertion", () => {
  const state = useLyricsStore.getState;
  state().openDocument(2, {
    lrc: null,
    lrcx: "[00:01.000]A\n[00:01.000][meta:minor]0\n[00:02.000]B",
  });
  render(<Roles fileId={2} />);
  expect(screen.getAllByText("Maj")).toHaveLength(2);
  fireEvent.click(screen.getByText("A"));
  fireEvent.click(screen.getByText("B"), { shiftKey: true });
  act(() => {
    state().setLrcx("X\nA\nB");
    state().parse();
    state().role.setRoleOfSelectedLines(1);
  });
  expect(state().role.selectedLines).toEqual([]);
  expect(state().lyrics?.lines[0].attachments["meta:role"]).toBeUndefined();
});
