import { buildTimeTag, scanLrcx, type SourceRow } from "lyrics-kit/core";

export function inspectOffset(raw: string, rows: SourceRow[]) {
  let offset: { row: SourceRow; ms: number } | undefined;
  for (const row of rows) {
    const line = raw.slice(...row.span);
    if (!/^\s*\[\s*offset(?=[:\]\s]|$)/i.test(line)) continue;
    if (offset) return { row, error: "Only one offset header is allowed." };
    const match = /^\[offset:([+-]?\d+)\]$/.exec(line);
    const ms = Number(match?.[1]);
    if (!Number.isSafeInteger(ms))
      return {
        row,
        error: "Use [offset:ms] with a safe integer millisecond value.",
      };
    offset = { row, ms };
  }
  return offset;
}

type Repair =
  | { kind: "expand" | "offset" }
  | { kind: "nudge"; baseLine: number; attachmentLines: readonly number[] };

export function planRepair(
  raw: string,
  repair: Repair,
  durationMs: number | null,
) {
  const rows = scanLrcx(raw);
  const offset = inspectOffset(raw, rows);
  if (offset && "error" in offset) throw new Error(offset.error);
  if (repair.kind === "offset" && !offset) return raw;
  const delta =
    repair.kind === "nudge"
      ? 1
      : repair.kind === "offset" && offset
        ? -offset.ms
        : 0;
  const changed = (ms: number) => {
    const value = ms + delta;
    if (
      !Number.isSafeInteger(ms) ||
      !Number.isSafeInteger(value) ||
      value < 0 ||
      (durationMs != null && value > durationMs)
    )
      throw new Error("Repair would move timing outside the track.");
    return value;
  };
  const separator = raw.match(/\r\n?|\n/)?.[0] ?? "\n";
  const lines = raw.split(/\r\n?|\n/);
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
    const absoluteTaps = r.kind === "attachment" && r.tag === "tags";
    if (!r.startsMs.length && !(repair.kind === "offset" && absoluteTaps))
      continue;
    if (repair.kind === "nudge" && !selected.has(r.line)) continue;
    if (repair.kind === "expand" && r.startsMs.length === 1) continue;
    let body = lines[r.line - 1].replace(
      /^(?:\[[+-]?\d+:\d+(?:\.\d+)?\])+/,
      "",
    );
    if (absoluteTaps) {
      if (r.startsMs.length > 1)
        throw new Error(
          "Assign absolute marks to one occurrence before expanding.",
        );
      body = body.replace(/\d+/g, (value) => String(changed(Number(value))));
    }
    const stamps = r.startsMs.map(
      (ms) => `[${buildTimeTag(changed(ms) / 1000)}]`,
    );
    lines[r.line - 1] =
      repair.kind === "expand"
        ? stamps.map((stamp) => stamp + body).join(separator)
        : stamps.join("") + body;
  }
  return lines
    .filter((_, i) => repair.kind !== "offset" || i + 1 !== offset?.row.line)
    .join(separator);
}
