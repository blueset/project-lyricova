import type { StateCreator } from "zustand";
import type { LyricsState, RoleSlice } from "./sliceTypes";
import { METADATA_MINOR, METADATA_ROLE } from "lyrics-kit/core";

export const createRoleSlice: StateCreator<
  LyricsState,
  [["zustand/immer", never], ["zustand/devtools", never]],
  [],
  RoleSlice
> = (set, get) => {
  function selected() {
    const { rowIds, role } = get();
    return role.selectedLines
      .map((id) => rowIds.indexOf(id))
      .filter((i) => i >= 0);
  }
  function apply(
    index: number | number[],
    tag: typeof METADATA_MINOR | typeof METADATA_ROLE,
    value: number,
  ) {
    const indices = Array.isArray(index) ? index : [index];
    if (!indices.length || !get().lyrics) return;
    get().commitEdit("singer settings", (doc) => {
      for (const i of indices) {
        const line = doc.lines[i];
        if (!line) continue;
        if (value)
          line.attachments[tag] = { type: "plain_text", text: String(value) };
        else delete line.attachments[tag];
      }
    });
  }
  return {
    role: {
      selectedLines: [],
      setSelectedLines(lines) {
        set((s) => {
          s.role.selectedLines = lines;
        });
      },
      setRoleByIndex: (i, role) => apply(i, METADATA_ROLE, role),
      setMinorByIndex: (i, minor) => apply(i, METADATA_MINOR, Number(minor)),
      setRoleOfSelectedLines: (role) => apply(selected(), METADATA_ROLE, role),
      setMinorOfSelectedLines: (minor) =>
        apply(selected(), METADATA_MINOR, Number(minor)),
    },
  };
};
