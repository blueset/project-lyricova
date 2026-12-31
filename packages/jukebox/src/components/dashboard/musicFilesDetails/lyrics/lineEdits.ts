import { Lyrics, type LyricsLineJSON, type LyricsJSON } from "lyrics-kit/core";
import { TextIndexMap } from "@/frontendUtils/textIndexMap";
import { syncMarkedLine, toMs } from "./lyricTime";

export type LineEdit =
  | { kind: "split"; index: number; column: number; atMs?: number }
  | { kind: "merge"; index: number; separator: string }
  | { kind: "trim" | "extract" };

function times(line: LyricsLineJSON) {
  const a = line.attachments;
  if (a.tags) return a.tags.values;
  if (!a.tt) return;
  const result = Array.from(
    { length: line.content.length + 1 },
    (): number[] => [],
  );
  for (const t of a.tt.tags) result[t.index].push(line.position + t.timeTag);
  return result;
}
function part(line: LyricsLineJSON, start: number, end: number) {
  const out = structuredClone(line);
  const a = out.attachments;
  out.content = line.content.slice(start, end);
  for (const key of ["fu", "ro"] as const) {
    const labels = a[key]?.attachment;
    if (!labels) continue;
    if (
      labels.some(
        ({ range: [l, r] }) => (l < start && r > start) || (l < end && r > end),
      )
    )
      throw new Error("Split the crossing reading first in Furigana.");
    const kept = labels.filter(({ range: [l, r] }) => l >= start && r <= end);
    for (const label of kept) {
      label.range[0] -= start;
      label.range[1] -= start;
    }
    if (kept.length) a[key] = { type: "range", attachment: kept };
    else delete a[key];
  }
  if (a.dots) a.dots.values = a.dots.values.slice(start, end + 1);
  if (a.tags) a.tags.values = a.tags.values.slice(start, end + 1);
  if (a.tt)
    a.tt.tags = a.tt.tags
      .filter((t) => t.index >= start && t.index <= end)
      .map((t) => ({ ...t, index: t.index - start }));
  return out;
}
function known(line: LyricsLineJSON) {
  for (const key of Object.keys(line.attachments)) {
    if (!/^(?:tags|tt|dots|fu|ro|tr(?::.*)?|meta:role|meta:minor)$/.test(key))
      throw new Error(
        `Resolve the [${key}] attachment before changing this line.`,
      );
  }
}
export function editLines(raw: string, edit: LineEdit, displayed?: LyricsJSON) {
  // The stored order can differ from parser order after a retiming.
  const doc = displayed ? structuredClone(displayed) : new Lyrics(raw).toJSON();
  const lines = doc.lines;
  if (edit.kind === "split") {
    const { column: c, index } = edit;
    const line = lines[index];
    if (
      !line ||
      c <= 0 ||
      c >= line.content.length ||
      !new TextIndexMap(line.content).inspectUtf16(c).isGraphemeBoundary
    )
      throw new Error("Choose a character boundary within the line.");
    known(line);
    const marks = times(line);
    const at = marks?.[c]?.[0] ?? (edit.atMs == null ? NaN : edit.atMs / 1000);
    if (!Number.isFinite(at) || at <= line.position)
      throw new Error(
        "Choose a recorded boundary or enter a later split time.",
      );
    const left = part(line, 0, c),
      right = part(line, c, line.content.length);
    right.position = at;
    for (const key of Object.keys(right.attachments))
      if (/^tr(:|$)/.test(key)) delete right.attachments[key];
    if (marks) {
      left.attachments.tags = {
        type: "number_2d_array",
        values: [...marks.slice(0, c), [at]],
      };
      right.attachments.tags = {
        type: "number_2d_array",
        values: [marks[c]?.length ? marks[c] : [at], ...marks.slice(c + 1)],
      };
      if (left.attachments.dots) left.attachments.dots.values[c] = -1;
      if (right.attachments.dots)
        right.attachments.dots.values[0] = Math.max(
          1,
          right.attachments.dots.values[0] ?? 0,
        );
      syncMarkedLine(left);
      syncMarkedLine(right);
    }
    if (
      line.attachments.tt?.duration != null &&
      left.attachments.tt &&
      right.attachments.tt
    ) {
      const duration = line.attachments.tt.duration - (at - line.position);
      if (duration <= 0) throw new Error("Split must precede the end time.");
      left.attachments.tt.duration = at - line.position;
      right.attachments.tt.duration = duration;
    }
    lines.splice(index, 1, left, right);
  } else if (edit.kind === "merge") {
    const { index, separator } = edit;
    const left = lines[index],
      right = lines[index + 1];
    if (!left || !right) throw new Error("There is no next line.");
    known(left);
    known(right);
    const a = left.attachments,
      b = right.attachments;
    for (const key of ["meta:role", "meta:minor"] as const)
      if ((a[key]?.text ?? "0") !== (b[key]?.text ?? "0"))
        throw new Error("Resolve different roles in Roles before merging.");
    const first = times(left),
      second = times(right);
    const shift = left.content.length + separator.length;
    if (first || second) {
      if (
        !first ||
        !second ||
        !first[left.content.length]?.length ||
        !second[0]?.length
      )
        throw new Error("Record both sides of the join first.");
      const finish = toMs(first[left.content.length][0]),
        begin = toMs(second[0][0]);
      if (finish > begin || (finish < begin && !separator))
        throw new Error(
          "Overlapping timing or pause needs a separate boundary.",
        );
      const joined = [
        ...first.slice(0, left.content.length),
        ...Array.from({ length: separator.length }, (): number[] => []),
        ...second,
      ];
      if (finish < begin)
        joined[left.content.length] = first[left.content.length];
      a.tags = { type: "number_2d_array", values: joined };
      syncMarkedLine(left);
      if (a.tt)
        a.tt.duration =
          b.tt?.duration == null
            ? undefined
            : right.position + b.tt.duration - left.position;
    } else if (Number.isFinite(right.position))
      throw new Error("Cannot discard a timed start. Record the join first.");
    if (a.dots || b.dots) {
      const dots = Array.from({ length: shift }, (_, i) =>
        i < left.content.length ? (a.dots?.values[i] ?? 0) : 0,
      );
      if (separator && a.tags?.values[left.content.length]?.length)
        dots[left.content.length] = -1;
      a.dots = {
        type: "number_array",
        values: [...dots, ...(b.dots?.values ?? [])],
      };
    }
    for (const key of ["fu", "ro"] as const) {
      const labels = b[key]?.attachment;
      if (labels)
        a[key] = {
          type: "range",
          attachment: [
            ...(a[key]?.attachment ?? []),
            ...labels.map(({ content, range: [l, r] }) => ({
              content,
              range: [l + shift, r + shift] as [number, number],
            })),
          ],
        };
    }
    for (const [key, value] of Object.entries(b))
      if (/^tr(:|$)/.test(key) && value?.type === "plain_text") {
        const prev = a[key];
        a[key] = {
          type: "plain_text",
          text:
            prev?.type === "plain_text"
              ? prev.text + " " + value.text
              : value.text,
        };
      }
    left.content += separator + right.content;
    lines.splice(index + 1, 1);
  } else {
    lines.forEach((line, index) => {
      const text = line.content;
      const match =
        edit.kind === "extract"
          ? (text.match(/^(.*?)\s*[\/／]\s*(.+)$/) ??
            text.match(/^(.*?)【(.*)】$/))
          : null;
      if (edit.kind === "extract" && !match) return;
      const kept = match ? match[1] : text.trim();
      if (kept === text) return;
      known(line);
      const start = text.indexOf(kept),
        end = start + kept.length;
      const a = line.attachments;
      if (
        a.tt?.tags.some((t) => t.index < start || t.index > end) ||
        a.tags?.values.some((m, i) => m.length && (i < start || i > end)) ||
        a.dots?.values.some((d, i) => d && (i < start || i > end))
      )
        throw new Error(
          `Line ${index + 1}: removing text would discard marks.`,
        );
      const result = part(line, start, end);
      if (match) {
        if (a.tr)
          throw new Error(`Line ${index + 1} already has a translation.`);
        result.attachments.tr = { type: "plain_text", text: match[2] };
      }
      lines[index] = result;
    });
  }
  return Lyrics.fromJSON(doc).toString();
}
