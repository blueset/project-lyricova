import {
  Lyrics,
  scanLrcx,
  type LyricsJSON,
  type SourceRow,
} from "lyrics-kit/core";
import { isEqual } from "lodash";
import { validateFuriganaAnnotations } from "@/components/public/lyrics/glyph/furiganaValidation";
import {
  validateRevealTags,
  KaraokeTimingError,
} from "@/components/public/lyrics/glyph/karaokeTiming";
import { TextIndexMap } from "@/frontendUtils/textIndexMap";
import type { Format } from "./state/sliceTypes";
import { inspectOffset } from "./normalizeLyrics";

export interface Issue {
  rule: string;
  severity: "error" | "warning" | "info";
  format: Format;
  revision: number;
  message: string;
  span?: [number, number];
  line?: number;
}

export function inspectSource(text: string, format: Format, revision: number) {
  const rows = scanLrcx(text);
  const issues: Issue[] = [];
  function report(
    rule: string,
    message: string,
    row?: SourceRow,
    severity: Issue["severity"] = "error",
  ) {
    issues.push({
      rule,
      message,
      format,
      revision,
      severity,
      line: row?.line,
      span: row?.span,
    });
  }
  const offset = inspectOffset(text, rows);
  if (offset && "error" in offset) report("offset", offset.error, offset.row);
  const keys = new Map<number, SourceRow>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.kind !== "text" || !row.startsMs.length) continue;
    if (row.startsMs.length > 1)
      report(
        "expand",
        "Expand repeated starts before editing occurrences separately.",
        row,
        "info",
      );
    const inlineTranslation = /【[^【】]+】$/.test(row.body);
    for (const ms of row.startsMs) {
      if (inlineTranslation) seen.add(`${ms}:tr`);
      if (keys.has(ms))
        report(
          "duplicate-start",
          `Start time shared with line ${keys.get(ms)?.line}. Check attachment ownership.`,
          row,
          format === "lrcx" ? "error" : "warning",
        );
      else keys.set(ms, row);
    }
  }
  if (format === "lrcx") {
    let untimedOwner = 0;
    for (const row of rows) {
      if (row.kind === "text" || row.kind === "blank") untimedOwner = row.line;
      if (row.kind !== "attachment") continue;
      if (row.tag === "tags" && row.startsMs.length > 1)
        report(
          "absolute-repeat",
          "Assign absolute taps separately for each occurrence.",
          row,
        );
      const owners = row.startsMs.length
        ? row.startsMs
        : [`untimed-${untimedOwner}`];
      for (const ms of owners) {
        if (typeof ms === "number" && !keys.has(ms))
          report("orphan", "Attachment has no matching lyric.", row);
        const key = `${ms}:${row.tag}`;
        if (seen.has(key))
          report(
            "duplicate-attachment",
            "Another attachment has this key.",
            row,
          );
        seen.add(key);
      }
      if (row.tag === "tt" && !/^(?:<\d+,\d+>)*(?:<\d+>)?$/.test(row.body))
        report("syntax", "Invalid word time tag.", row);
      if (
        (row.tag === "fu" || row.tag === "ro") &&
        !/^(?:<[^,]+,\d+,\d+>)*$/.test(row.body)
      )
        report("syntax", "Invalid reading range.", row);
      if (
        row.tag === "tags" &&
        !/^(?:\d+(?:\/\d+)*)?(?:,(?:\d+(?:\/\d+)*)?)*$/.test(row.body)
      )
        report("syntax", "Missing or invalid tap.", row);
    }
  }
  let model: LyricsJSON | undefined;
  if (
    issues.some((i) => i.rule === "duplicate-attachment" || i.rule === "offset")
  )
    return { rows, issues, model };
  try {
    model = new Lyrics(text).toJSON();
  } catch (error) {
    report(
      "syntax",
      error instanceof Error ? error.message : "Invalid lyric document.",
    );
  }
  if (format === "lrcx")
    model?.lines.forEach(({ content, position, attachments: a }) => {
      const row = keys.get(Math.round(position * 1000));
      const ruby = a.fu?.attachment ?? [];
      if (
        ruby.length &&
        validateFuriganaAnnotations(
          content,
          ruby.map(({ content, range: [leftIndex, rightIndex] }) => ({
            content,
            leftIndex,
            rightIndex,
          })),
        ).issues.length
      )
        report(
          "ruby",
          "Reading spans overlap or split the text incorrectly.",
          row,
        );
      if (
        (a["meta:role"] && !/^[012]$/.test(a["meta:role"].text)) ||
        (a["meta:minor"] && !/^[01]$/.test(a["meta:minor"].text))
      )
        report("role", "Invalid singer or minor flag.", row);
      const marks = a.tags?.values ?? [];
      const dots = a.dots?.values ?? [];
      if (dots.some((n) => !Number.isInteger(n) || n < -1 || n > 8))
        report("dots", "Invalid dot count.", row);
      if (!a.tt && !marks.length && !dots.length) return;
      const map = new TextIndexMap(content);
      const boundary = (i: number) =>
        i <= content.length && map.inspectUtf16(i).isGraphemeBoundary;
      const tags = a.tt?.tags ?? [];
      try {
        validateRevealTags(
          tags.map((t) => ({ index: t.index, time: t.timeTag })),
          content.length,
        );
      } catch (e) {
        if (!(e instanceof KaraokeTimingError)) throw e;
        report("timing", e.message, row);
        return;
      }
      if (
        tags.some((t) => !boundary(t.index)) ||
        dots.some((n, i) => n && !boundary(i)) ||
        marks.some((m, i) => m.length && !boundary(i))
      )
        report(
          "boundary",
          "Timing splits a character or exceeds the line.",
          row,
        );
      const times = marks.length ? marks.flat() : tags.map((t) => t.timeTag);
      if (
        times.some(
          (v, i) => !Number.isFinite(v) || v < 0 || (i > 0 && v < times[i - 1]),
        )
      )
        report("order", "Times must be finite, nonnegative and in order.", row);
      if (
        marks.length &&
        tags.some(
          (t) =>
            Math.round((t.timeTag + position) * 1000) !==
            Math.round(marks[t.index]?.[0] * 1000),
        )
      )
        report("drift", "Word tags disagree with absolute taps.", row);
      if (dots.some((n, i) => Math.abs(n) > (marks[i]?.length ?? 0)))
        report("incomplete", "Some dots have not been timed.", row, "warning");
    });
  return { rows, issues, model };
}

export function validateOutput(
  text: string,
  format: Format,
  intended: LyricsJSON,
  revision: number,
) {
  const { issues, model } = inspectSource(text, format, revision);
  if (model && format === "lrcx") {
    const normalized = (doc: LyricsJSON) =>
      doc.lines
        .map((line) =>
          Lyrics.fromJSON({ ...doc, lines: [line], idTags: {} }).toString(),
        )
        .sort();
    if (
      !isEqual(model.idTags, intended.idTags) ||
      !isEqual(normalized(model), normalized(intended))
    ) {
      issues.push({
        rule: "loss",
        message: "Export would change lyric content or attachments.",
        format,
        revision,
        severity: "error",
      });
    }
  }
  return issues;
}
