import type { StateCreator } from "zustand";
import { toast } from "sonner";
import type { LyricsLineJSON } from "lyrics-kit/core";
import { TextIndexMap } from "@/frontendUtils/textIndexMap";
import { moveSlot, type Position } from "../inlineTagging/slots";
import {
  fileMs,
  mediaSeconds,
  offsetOf,
  syncMarkedLine,
  toMs,
} from "../lyricTime";
import type { InlineTaggingSlice, LyricsState } from "./sliceTypes";

function importMarks(line: LyricsLineJSON) {
  const a = line.attachments;
  const tags = a.tt?.tags;
  if (!tags?.length) return;
  const size = line.content.length + 1;
  const dots = Array<number>(size).fill(0);
  const marks = Array.from({ length: size }, (): number[] => []);
  for (const [i, tag] of tags.entries()) {
    if (!marks[tag.index]) continue;
    dots[tag.index] =
      i === tags.length - 1 && tag.index === line.content.length ? -1 : 1;
    marks[tag.index].push(
      ((Number.isFinite(line.position) ? toMs(line.position) : 0) +
        toMs(tag.timeTag)) /
        1000,
    );
  }
  if (!a.dots?.values.some(Boolean))
    a.dots = { type: "number_array", values: dots };
  if (!a.tags?.values.some((col) => col.length))
    a.tags = { type: "number_2d_array", values: marks };
}

export const createInlineTaggingSlice: StateCreator<
  LyricsState,
  [["zustand/immer", never], ["zustand/devtools", never]],
  [],
  InlineTaggingSlice
> = (set, get) => {
  let preferred: number | undefined;
  let previous: LyricsState["lyrics"];
  const history: { at: Position; before: LyricsLineJSON; anchor: number }[] =
    [];
  const lines = () => get().lyrics?.lines ?? [];
  function relocate(position: Position) {
    history.length = 0;
    set((s) => {
      s.inlineTagging.dotCursorPosition = position;
    });
  }
  function navigate(dir: "up" | "down" | "left" | "right") {
    const from = get().inlineTagging.dotCursorPosition;
    preferred =
      dir === "up" || dir === "down" ? (preferred ?? from[1]) : undefined;
    relocate(moveSlot(lines(), from, dir, preferred));
  }
  function moveText(dr: number, dc: number) {
    const rows = lines();
    let [r, c] = get().inlineTagging.cursorPosition;
    if (!rows.length) return;
    r = Math.min(rows.length - 1, Math.max(0, r + dr));
    const map = new TextIndexMap(rows[r].content);
    const boundary = map.inspectUtf16(Math.min(c, map.utf16Length));
    const col =
      boundary.grapheme ??
      map.utf16ToGrapheme(boundary.containingGrapheme!.utf16[0]);
    if (dc < 0 && col === 0 && r > 0) {
      r--;
      c = rows[r].content.length;
    } else if (dc > 0 && col === map.graphemeLength && r + 1 < rows.length) {
      r++;
      c = 0;
    } else
      c = map.graphemeToUtf16(
        Math.max(0, Math.min(map.graphemeLength, col + dc)),
      );
    get().inlineTagging.setCursorPosition([r, c]);
  }
  function pattern(changes: Map<number, number[]>) {
    let lost = 0;
    for (const [r, dots] of changes) {
      lines()[r].attachments.tags?.values.forEach((col, c) => {
        lost += Math.max(0, col.length - Math.abs(dots[c] ?? 0));
      });
    }
    if (
      lost &&
      !window.confirm(
        `Changing ${changes.size} patterns will remove ${lost} recorded taps. Continue?`,
      )
    )
      return;
    get().commitEdit("dot pattern", (doc) => {
      for (const [r, dots] of changes) {
        const line = doc.lines[r];
        line.attachments.dots = { type: "number_array", values: [...dots] };
        const marks = line.attachments.tags?.values;
        if (marks) {
          marks.forEach((col, c) => {
            if (col.length > Math.abs(dots[c] ?? 0))
              col.splice(Math.abs(dots[c] ?? 0));
          });
          syncMarkedLine(line);
        }
      }
    });
  }
  function apply(r: number, dots: number[], all: boolean) {
    const changes = new Map<number, number[]>([[r, dots]]);
    if (all)
      lines().forEach((line, i) => {
        if (line.content === lines()[r].content) changes.set(i, dots);
      });
    pattern(changes);
  }
  function changeDot(kind: "add" | "remove" | "hold") {
    const {
      cursorPosition: [r, c],
      autoApplyIdentical,
    } = get().inlineTagging;
    const line = lines()[r];
    if (!line) return;
    const dots = Array.from(
      { length: line.content.length + 1 },
      (_, i) => line.attachments.dots?.values[i] ?? 0,
    );
    dots[c] =
      kind === "hold"
        ? -1
        : kind === "remove"
          ? Math.max(0, dots[c] - 1)
          : Math.max(1, Math.min(8, dots[c] + 1));
    apply(r, dots, autoApplyIdentical);
  }
  function record(seconds: number, edge?: "down" | "up") {
    const state = get();
    const at = state.inlineTagging.dotCursorPosition;
    const [row, column, tap] = at;
    const line = lines()[row];
    const count = line?.attachments.dots?.values[column];
    if (!line || !count || tap >= Math.abs(count) || !Number.isFinite(seconds))
      return;
    const taps = line.attachments.tags?.values[column] ?? [];
    if (tap > taps.length) {
      relocate([row, column, taps.length]);
      toast.info("Record the preceding tap first.");
      return;
    }
    const ms = fileMs(seconds, offsetOf(state.lyrics));
    if (!Number.isFinite(ms) || ms < 0) {
      toast.error("Invalid lyric time. Check the offset.");
      return;
    }
    if (previous !== state.lyrics) history.length = 0;
    const next = edge ? moveSlot(lines(), at, "right") : at;
    if (edge !== "up" || history.at(-1)?.at[0] !== row)
      history.push({ at, before: line, anchor: seconds });
    set((s) => {
      const target = s.lyrics!.lines[row];
      const tags = (target.attachments.tags ??= {
        type: "number_2d_array",
        values: [],
      });
      while (tags.values.length <= column) tags.values.push([]);
      tags.values[column][tap] = ms / 1000;
      syncMarkedLine(target);
      s.pendingTiming.push({
        seq: s.stamp.revision + 1,
        row,
        column,
        tap,
        fileMs: ms,
      });
      s.inlineTagging.dotCursorPosition = next;
      s.stamp.revision++;
      s.undoLabel = undefined;
    });
    previous = get().lyrics;
    if (!edge) get().debouncedGenerate();
  }
  function remove(selected: boolean, seek?: (time: number) => void, rate = 1) {
    const state = get();
    if (previous !== state.lyrics || selected) history.length = 0;
    const last = history.pop();
    let pos = last?.at ?? state.inlineTagging.dotCursorPosition;
    if (!last && !selected) {
      while (true) {
        const left = moveSlot(lines(), pos, "left");
        if (left === pos) return;
        pos = left;
        if (lines()[pos[0]].attachments.tags?.values[pos[1]]?.[pos[2]] != null)
          break;
      }
    }
    const [r, c, t] = pos;
    const col = lines()[r]?.attachments.tags?.values[c];
    if (col?.[t] == null) return;
    if (!last && t !== col.length - 1) {
      toast.info("Clear later taps in this column first.");
      return;
    }
    const anchor =
      last?.anchor ?? mediaSeconds(toMs(col[t]), offsetOf(state.lyrics));
    set((s) => {
      const doc = s.lyrics!;
      const seq = s.stamp.revision + 1;
      if (last) {
        doc.lines[r] = last.before;
        const old = last.before.attachments.tags;
        if (old && old.values.length <= c) {
          doc.lines[r] = {
            ...last.before,
            attachments: {
              ...last.before.attachments,
              tags: {
                ...old,
                values: [
                  ...old.values,
                  ...Array.from(
                    { length: c + 1 - old.values.length },
                    (): number[] => [],
                  ),
                ],
              },
            },
          };
        }
        // A paired gesture can overwrite two taps or straddle a flush.
        const { position, attachments } = doc.lines[r];
        s.pendingTiming.push({
          seq,
          row: r,
          restore: {
            startMs: Number.isFinite(position) ? toMs(position) : null,
            values: attachments.tags?.values,
            tt: attachments.tt,
          },
        });
      } else {
        const line = doc.lines[r];
        line.attachments.tags!.values[c].pop();
        syncMarkedLine(line);
        s.pendingTiming.push({ seq, row: r, column: c, tap: t, fileMs: null });
      }
      s.inlineTagging.dotCursorPosition = pos;
      s.stamp.revision++;
      s.undoLabel = undefined;
    });
    previous = get().lyrics;
    if (seek && Number.isFinite(anchor)) seek(Math.max(0, anchor - 3 * rate));
  }
  return {
    inlineTagging: {
      cursorPosition: [0, 0],
      dotCursorPosition: [0, 0, 0],
      autoApplyIdentical: true,
      currentLine: {
        indices: [],
        start: Infinity,
        end: -Infinity,
        borderIndex: -Infinity,
      },
      setCurrentLine(line) {
        set((s) => {
          s.inlineTagging.currentLine = line;
        });
      },
      setCursorPosition(position) {
        preferred = undefined;
        history.length = 0;
        set((s) => {
          s.inlineTagging.cursorPosition = position;
          s.inlineTagging.dotCursorPosition = [...position, 0];
        });
      },
      setDotCursorPosition: relocate,
      moveCursorUp: () => moveText(-1, 0),
      moveCursorDown: () => moveText(1, 0),
      moveCursorLeft: () => moveText(0, -1),
      moveCursorRight: () => moveText(0, 1),
      moveDotCursorUp: () => navigate("up"),
      moveDotCursorDown: () => navigate("down"),
      moveDotCursorLeft: () => navigate("left"),
      moveDotCursorRight: () => navigate("right"),
      setDot: () => changeDot("add"),
      setHoldDot: () => changeDot("hold"),
      dropDot: () => changeDot("remove"),
      setMark: (time) => record(Math.max(0, time - 0.2)),
      recordEdge: record,
      dropMark: (seek, rate) => remove(false, seek, rate),
      clearTap: () => remove(true),
      populateDotsAndMarks() {
        get().flushPendingEdits();
        set((s) => {
          s.lyrics?.lines.forEach(importMarks);
        });
        get().acceptProjection();
      },
      applyMarksToIdenticalLines(index) {
        const dots = lines()[index]?.attachments.dots?.values;
        if (!dots?.some(Boolean)) {
          toast.info("No dots to copy.");
          return;
        }
        apply(index, dots, true);
      },
      setDots(dots) {
        if (dots.length !== lines().length) {
          toast.error("The lyric rows changed.");
          return;
        }
        pattern(new Map(dots.map((row, i) => [i, row])));
      },
      setAutoApplyIdentical(value) {
        set((s) => {
          s.inlineTagging.autoApplyIdentical = value;
        });
      },
    },
  };
};
