import { it, expect } from "vitest";
import { Lyrics } from "lyrics-kit/core";
import { previewTimeline } from "./previewTimeline";
import { buildWebVtt } from "./webVttCues";

it("keeps source identity through sorting, offset conversion and partial timing", () => {
  const doc = new Lyrics(
    "[offset:500]\n\n[00:04.000]B\n[00:01.000]ABC\n[00:01.000][tt]<0,0><500,1>",
  ).toJSON();
  const rows = previewTimeline(doc, 8);
  expect(rows.map((r) => [r.start, r.end])).toEqual([
    [null, null],
    [3.5, 8],
    [0.5, 3.5],
  ]);
  expect(
    rows
      .filter(
        (r) => r.start !== null && r.end !== null && r.start <= 2 && 2 < r.end,
      )
      .map((r) => r.sourceIndex),
  ).toEqual([2]);
});
it("keeps partial translations, escapes literal tags and emits valid final cues", () => {
  const doc = new Lyrics(
    "[00:01.000]A<B\n[00:01.000][tt]<0,0><500,1>\n[00:01.000][tr:en]A & B\n[00:04.000]End\n[00:04.000][tt]\n[00:04.000][meta:role]2\n[00:04.000][meta:minor]0",
  ).toJSON();
  const vtt = buildWebVtt(previewTimeline(doc, 3600));
  expect(vtt).toContain("01:00:00.000");
  expect(vtt).toContain("align:center");
  expect(vtt).toContain("End");
  expect(vtt).not.toContain("<c.tt.min>");
  expect(vtt).toContain("&lt;B");
  expect(vtt.match(/A &amp; B/g)).toHaveLength(2);
  expect(vtt.match(/ --> /g)).toHaveLength(3);
});
