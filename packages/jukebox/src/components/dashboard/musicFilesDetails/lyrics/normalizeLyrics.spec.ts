import { expect, it } from "vitest";
import { Lyrics } from "lyrics-kit/core";
import { planRepair } from "./normalizeLyrics";
import { inspectSource } from "./diagnostics";
it.each([
  "[offset:250]\n[offset:500]",
  "[offset:250]\n[Offset:250]",
  "[Offset:500]",
  "[offset:500ms]",
  "[offset:]",
  "[offset:100",
  "[offset:9007199254740992]",
])("refuses to normalize or save an ambiguous offset: %s", (header) => {
  const raw = `${header}\n[00:02.000]A`;
  expect(() => planRepair(raw, { kind: "offset" }, null)).toThrow(/offset/i);
  for (const format of ["lrc", "lrcx"] as const) {
    expect(inspectSource(raw, format, 1).issues).toContainEqual(
      expect.objectContaining({ severity: "error", rule: "offset" }),
    );
  }
});
it("keeps untimed rows' absolute taps at the same audible time", () => {
  expect(
    planRepair("[offset:-500]\nA\n[tags]0,100", { kind: "offset" }, null),
  ).toBe("A\n[tags]500,600");
});
it("separates a chosen occurrence with its own attachments only", () => {
  const raw =
    "[00:12.000]A\n[00:12.000][meta:role]1\n[00:12.000]B\n[00:12.000][meta:role]2\n[00:12.000][tags]12000,13000";
  const repair = {
    kind: "nudge",
    baseLine: 3,
    attachmentLines: [4, 5],
  } as const;
  const next = planRepair(raw, repair, 30000);
  expect(new Lyrics(next).lines.map((l) => l.attachments.role)).toEqual([1, 2]);
  expect(next).toContain("[00:12.001][tags]12001,13001");
  expect(() => planRepair(raw + "\n[00:12.001]C", repair, 30000)).toThrow(
    /occupied/,
  );
});
it("converts signed offsets exactly once without moving relative tags", () => {
  const raw =
    "[offset:500]\n[00:02.000]AB\n[00:02.000][tags]2000,2400,3000\n[00:02.000][tt]<0,0><400,1><1000,2>";
  const next = planRepair(raw, { kind: "offset" }, 30000);
  expect(next).toBe(
    "[00:01.500]AB\n[00:01.500][tags]1500,1900,2500\n[00:01.500][tt]<0,0><400,1><1000,2>",
  );
  expect(planRepair(next, { kind: "offset" }, 30000)).toBe(next);
  expect(() =>
    planRepair(raw.replace("500]", "2500]"), { kind: "offset" }, 30000),
  ).toThrow();
});
it("expands compact base and attachment rows independently", () => {
  const raw =
    "[00:01.000][00:05.000]Hi\n[00:01.000][00:05.000][tr:fr]Salut\n[00:05.000][meta:role]2";
  const expanded = planRepair(raw, { kind: "expand" }, 30000);
  expect(expanded.split("\n")).toHaveLength(5);
  expect(
    new Lyrics(expanded).lines.map((l) => [
      l.attachments.translation("fr"),
      l.attachments.role,
    ]),
  ).toEqual([
    ["Salut", 0],
    ["Salut", 2],
  ]);
});
