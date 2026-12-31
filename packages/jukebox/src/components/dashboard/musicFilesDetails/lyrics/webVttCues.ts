import { Attachments } from "lyrics-kit/core";
import type { PreviewRow } from "./previewTimeline";
import { toMs } from "./lyricTime";

function stamp(ms: number) {
  const parts = [
    Math.floor(ms / 3600000),
    Math.floor(ms / 60000) % 60,
    Math.floor(ms / 1000) % 60,
  ];
  return (
    parts.map((v) => String(v).padStart(2, "0")).join(":") +
    "." +
    String(ms % 1000).padStart(3, "0")
  );
}
function escapeText(s: string) {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
function body(row: PreviewRow, index: number) {
  const { content, attachments } = row.line;
  const a = Attachments.fromJSON(attachments);
  let text = "",
    ptr = 0;
  for (const {
    content: ruby,
    range: [l, r],
  } of attachments.fu?.attachment ?? []) {
    if (l < ptr || r > index || r > content.length || l >= r) continue;
    text +=
      escapeText(content.slice(ptr, l)) +
      `<ruby>${escapeText(content.slice(l, r))}<rt>${escapeText(ruby)}</rt></ruby>`;
    ptr = r;
  }
  text += escapeText(content.slice(ptr, index));
  if (index < content.length)
    text += `<c.pndg>${escapeText(content.slice(index))}</c>`;
  const label = `[${stamp(Math.max(0, toMs(row.start!)))}] #${row.sourceIndex + 1} R${a.role}`;
  const translations = Object.entries(a.translations).map(
    ([lang, value]) =>
      `<c.lang>${escapeText(lang || "-")}:</c> ${escapeText(value)}`,
  );
  return [`<c.tt${a.minor ? ".min" : ""}>${label}</c>`, text, ...translations]
    .filter(Boolean)
    .join("\n");
}

export function buildWebVtt(rows: readonly PreviewRow[]) {
  const cues: { time: number; text: string }[] = [];
  const layers: number[] = [];
  for (const row of rows.toSorted(
    (a, b) => (a.start ?? Infinity) - (b.start ?? Infinity),
  )) {
    if (row.start === null || row.end === null) continue;
    let start = Math.max(0, toMs(row.start));
    const end = toMs(row.end);
    if (end <= start) continue;
    let layer = layers.findIndex((t) => t <= start);
    if (layer < 0) layer = layers.length;
    layers[layer] = end;
    const role = Number(row.line.attachments["meta:role"]?.text ?? 0);
    const settings = `line:${layer * 4} align:${role === 2 ? "center" : role === 1 ? "end" : "start"}`;
    function add(until: number, index: number) {
      if (until <= start) return;
      cues.push({
        time: start,
        text: `${stamp(start)} --> ${stamp(until)} ${settings}\n${body(row, index)}`,
      });
      start = until;
    }
    for (const mark of row.marks)
      add(Math.min(toMs(mark.time), end), mark.index);
    add(end, row.line.content.length);
  }
  const styles = `STYLE
::cue { font-family: Inter, "Source Han Sans", sans-serif; }
::cue(.tt) { font-variant-numeric: tabular-nums; }
::cue(.pndg) { opacity: 0.3; }
::cue(.min) { font-size: 0.75em; color: #00ffff; }
::cue(.lang) { font-size: 0.7em; color: #ffff00; }`;
  return (
    [
      "WEBVTT",
      styles,
      ...cues
        .sort((a, b) => a.time - b.time)
        .map((cue, i) => `${i + 1}\n${cue.text}`),
    ].join("\n\n") + "\n"
  );
}
