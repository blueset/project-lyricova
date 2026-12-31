import type { LyricsJSON, LyricsLineJSON } from "lyrics-kit/core";
import { playbackEnd } from "@/components/public/lyrics/glyph/lyricSegments";
import { mediaSeconds, offsetOf, toMs } from "./lyricTime";
export interface PreviewRow {
  sourceIndex: number;
  line: LyricsLineJSON;
  start: number | null;
  end: number | null;
  marks: { index: number; time: number }[];
}
export function previewTimeline(
  doc: LyricsJSON,
  duration: number | null,
): PreviewRow[] {
  const offset = offsetOf(doc);
  const rows = doc.lines.map((line, sourceIndex): PreviewRow => {
    const start = mediaSeconds(toMs(line.position), offset);
    return {
      line,
      sourceIndex,
      start: Number.isFinite(start) ? start : null,
      end: null,
      marks: [],
    };
  });
  const timed = rows
    .filter((row) => row.start !== null)
    .sort((a, b) => a.start! - b.start!);
  let next: number | undefined;
  for (let i = timed.length - 1; i >= 0; i--) {
    const row = timed[i],
      start = row.start!;
    if (timed[i + 1] && timed[i + 1].start !== start)
      next = timed[i + 1].start!;
    const tt = row.line.attachments.tt;
    const terminal = tt?.tags.at(-1);
    const length =
      tt?.duration ??
      (terminal?.index === row.line.content.length
        ? terminal.timeTag
        : undefined);
    row.end = playbackEnd(
      start,
      length === undefined ? undefined : start + length,
      next,
      duration,
    );
    row.marks = (tt?.tags ?? [])
      .map((t) => ({ index: t.index, time: start + t.timeTag }))
      .filter(
        (t) =>
          Number.isFinite(t.time) &&
          t.index >= 0 &&
          t.index <= row.line.content.length,
      );
  }
  return rows;
}
