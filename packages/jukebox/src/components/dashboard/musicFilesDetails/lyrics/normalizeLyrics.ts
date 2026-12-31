import { buildTimeTag, scanLrcx } from "lyrics-kit/core";

type Repair =
  | { kind: "expand" | "offset" }
  | { kind: "nudge"; baseLine: number; attachmentLines: readonly number[] };

export function planRepair(
  raw: string,
  repair: Repair,
  durationMs: number | null,
) {
  const rows = scanLrcx(raw);
  const offset = /^\[offset:([+-]?\d+)\]\r?$/im.exec(raw);
  if (repair.kind === "offset" && !offset) return raw;
  const changed = (ms: number, delta: number) => {
    const value = ms + delta;
    if (
      !Number.isSafeInteger(value) ||
      value < 0 ||
      (durationMs != null && value > durationMs)
    )
      throw new Error("Repair would move timing outside the track.");
    return value;
  };
  const separator = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const selected = new Set<number>();
  if (repair.kind === "nudge") {
    const base = rows.find((r) => r.line === repair.baseLine);
    if (!base || base.kind !== "text" || base.startsMs.length !== 1)
      throw new Error("Choose a single timed lyric.");
    const ms = base.startsMs[0];
    if (rows.some((r) => r.startsMs.includes(ms + 1)))
      throw new Error("The next millisecond is occupied.");
    selected.add(base.line);
    for (const n of repair.attachmentLines) {
      const a = rows.find((r) => r.line === n);
      if (
        a?.kind !== "attachment" ||
        a.startsMs.length !== 1 ||
        a.startsMs[0] !== ms
      )
        throw new Error("Check the selected attachments.");
      selected.add(n);
    }
  }
  for (const r of rows) {
    if (
      !r.startsMs.length ||
      (repair.kind === "nudge" && !selected.has(r.line))
    )
      continue;
    if (repair.kind === "expand" && r.startsMs.length === 1) continue;
    const delta =
      repair.kind === "nudge"
        ? 1
        : repair.kind === "offset"
          ? -Number(offset?.[1])
          : 0;
    let body = lines[r.line - 1].replace(
      /^(?:\[[+-]?\d+:\d+(?:\.\d+)?\])+/,
      "",
    );
    if (body.startsWith("[tags]")) {
      if (r.startsMs.length !== 1)
        throw new Error(
          "Assign absolute marks to one occurrence before expanding.",
        );
      body = body.replace(/\d+/g, (value) =>
        String(changed(Number(value), delta)),
      );
    }
    const stamps = r.startsMs.map(
      (ms) => `[${buildTimeTag(changed(ms, delta) / 1000)}]`,
    );
    lines[r.line - 1] =
      repair.kind === "expand"
        ? stamps.map((stamp) => stamp + body).join(separator)
        : stamps.join("") + body;
  }
  return lines
    .filter(
      (line) =>
        repair.kind !== "offset" || !/^\[offset:[+-]?\d+\]$/i.test(line),
    )
    .join(separator);
}
