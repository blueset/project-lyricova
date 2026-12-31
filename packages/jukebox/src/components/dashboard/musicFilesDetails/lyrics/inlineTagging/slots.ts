import { TextIndexMap } from "@/frontendUtils/textIndexMap";
import type { LyricsLineJSON } from "lyrics-kit/core";

export type Position = [row: number, column: number, tap: number];
const cache = new WeakMap<
  number[],
  { text: string; slots: Position[]; row: number }
>();
export function slotsFor(row: number, line: LyricsLineJSON) {
  const dots = line.attachments.dots?.values;
  if (!dots) return [];
  const hit = cache.get(dots);
  if (hit && hit.text === line.content && hit.row === row) return hit.slots;
  const map = new TextIndexMap(line.content);
  const slots: Position[] = [];
  dots.forEach((n, col) => {
    if (
      !n ||
      n < -1 ||
      n > 8 ||
      col > line.content.length ||
      !map.inspectUtf16(col).isGraphemeBoundary
    )
      return;
    for (let tap = 0; tap < Math.abs(n); tap++) slots.push([row, col, tap]);
  });
  cache.set(dots, { text: line.content, slots, row });
  return slots;
}

export function moveSlot(
  lines: LyricsLineJSON[],
  from: Position,
  dir: "up" | "down" | "left" | "right" | "resolve",
  preferred = from[1],
): Position {
  const [row, col, tap] = from;
  const vertical = dir === "up" || dir === "down";
  const step = dir === "left" || dir === "up" ? -1 : 1;
  for (
    let r = row + (vertical ? step : 0);
    r >= 0 && r < lines.length;
    r += step
  ) {
    const slots = slotsFor(r, lines[r]);
    if (!slots.length) continue;
    if (vertical)
      return slots.reduce((a, b) =>
        Math.abs(b[1] - preferred) < Math.abs(a[1] - preferred) ? b : a,
      );
    if (r !== row) return step === 1 ? slots[0] : slots[slots.length - 1];
    const found =
      step === 1
        ? slots.find(
            ([, c, t]) =>
              c > col || (c === col && t >= tap + (dir === "resolve" ? 0 : 1)),
          )
        : slots.findLast(([, c, t]) => c < col || (c === col && t < tap));
    if (found) return found;
  }
  if (dir === "left" && row === lines.length) {
    for (let r = row - 1; r >= 0; r--) {
      const last = slotsFor(r, lines[r]).at(-1);
      if (last) return last;
    }
  }
  return vertical || step === -1 ? from : [lines.length, 0, 0];
}
