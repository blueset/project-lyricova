import { expect, it } from "vitest";
import { Lyrics } from "lyrics-kit/core";
import { editLines } from "./lineEdits";
it("cuts the displayed row rather than a different row sorted to its old index", () => {
  const doc = new Lyrics("[00:01.000]AB\n[00:02.000]CD").toJSON();
  doc.lines[0].position = 3;
  const source = Lyrics.fromJSON(doc).toString();
  const edited = editLines(
    source,
    { kind: "split", index: 0, column: 1, atMs: 3500 },
    doc,
  );
  expect(new Lyrics(edited).lines.map((l) => l.content)).toEqual([
    "CD",
    "A",
    "B",
  ]);
});
const raw =
  "[ti:Test]\n[00:01.000]ABC\n[00:01.000][tags]1000,1500,2000,2500\n[00:01.000][dots]1,1,1,-1\n[00:01.000][tt]<0,0><500,1><1000,2><1500,3>\n[00:01.000][meta:role]2";
it("shares only the cut boundary and merges without timing drift", () => {
  const next = editLines(raw, { kind: "split", index: 0, column: 1 });
  expect(next).toContain("[00:01.500][tags]1500,2000,2500");
  expect(new Lyrics(next).lines.map((l) => l.attachments.role)).toEqual([2, 2]);
  const merged = editLines(next, { kind: "merge", index: 0, separator: "" });
  expect(new Lyrics(merged).toJSON()).toEqual(new Lyrics(raw).toJSON());
});
it("reindexes trimmed ranges without extracting slash-separated taps", () => {
  const text = "[00:01.000]  漢字  \n[00:01.000][fu]<かんじ,2,4>";
  expect(editLines(text, { kind: "trim" })).toContain("[fu]<かんじ,0,2>");
  expect(
    editLines(raw.replace("1000,1500", "1000/1200,1500"), { kind: "extract" }),
  ).toContain("1000/1200");
});
