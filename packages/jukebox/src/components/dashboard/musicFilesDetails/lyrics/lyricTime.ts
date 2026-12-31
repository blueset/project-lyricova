import type { LyricsLineJSON, LyricsJSON } from "lyrics-kit/core";

export function offsetOf(doc: LyricsJSON | undefined) {
  return doc?.idTags.offset ? Number.parseInt(doc.idTags.offset, 10) : 0;
}
export const toMs = (seconds: number) => Math.round(seconds * 1000);
export const mediaSeconds = (fileMs: number, offsetMs: number) =>
  (fileMs - offsetMs) / 1000;
export const fileMs = (seconds: number, offsetMs: number) =>
  toMs(seconds) + offsetMs;

export function retime(
  line: LyricsLineJSON,
  mapMs: (ms: number) => number,
): LyricsLineJSON {
  if (!Number.isFinite(line.position)) return line;
  const old = toMs(line.position);
  const start = Math.round(mapMs(old));
  const relative = (seconds: number) =>
    (Math.round(mapMs(old + toMs(seconds))) - start) / 1000;
  const attachments = { ...line.attachments };
  const { tags, tt } = attachments;
  if (tags)
    attachments.tags = {
      ...tags,
      values: tags.values.map((column) =>
        column.map((t) => Math.round(mapMs(toMs(t))) / 1000),
      ),
    };
  if (tt)
    attachments.tt = {
      ...tt,
      tags: tt.tags.map((tag) => ({ ...tag, timeTag: relative(tag.timeTag) })),
      duration: tt.duration === undefined ? undefined : relative(tt.duration),
    };
  return { ...line, position: start / 1000, attachments };
}

/** Only the edited row owns its recorded taps; neighbors may overlap. */
export function syncMarkedLine(line: LyricsLineJSON): LyricsLineJSON {
  const { tags, tt } = line.attachments;
  const first = tags?.values.find((column) => column.length)?.[0];
  if (first == null || !tags) {
    delete line.attachments.tt;
    return line;
  }
  line.position = first;
  line.attachments.tt = {
    type: "time_tag",
    duration: tt?.duration,
    tags: tags.values.flatMap((column, index) =>
      column.length
        ? [{ index, timeTag: (toMs(column[0]) - toMs(first)) / 1000 }]
        : [],
    ),
  };
  return line;
}
