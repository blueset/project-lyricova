import { expect, it } from "vitest";
import { inspectSource } from "./diagnostics";
const rules = (source: string) =>
  inspectSource(source, "lrcx", 1).issues.map((i) => i.rule);
it.each([
  ["A\n[tr:en]first\n[tr:en]second", 3],
  ["[00:01.00]A【first】\n[00:01.00][tr]second", 2],
  ["[00:01.00][tr]first\n[00:01.00]A【second】", 1],
] as const)(
  "blocks duplicate translations before parsing %s",
  (source, line) => {
    const result = inspectSource(source, "lrcx", 1);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        rule: "duplicate-attachment",
        line,
        severity: "error",
      }),
    );
    expect(result.model).toBeUndefined();
  },
);
it("keeps different translation owners and languages independent", () => {
  expect(
    rules(
      "A\n[tr:en]one\nB\n[tr:en]two\n[00:01.00]C【three】\n[00:01.00][tr:en]four",
    ),
  ).toEqual([]);
});
it("detects duplicate keys before attachments are reassigned", () => {
  expect(
    rules("[00:59.9996]A\n[01:00.000]B\n[01:00.000][meta:role]2"),
  ).toContain("duplicate-start");
  expect(rules("[00:01.000]A\n[00:01.000][meta:role]2")).toEqual([]);
  expect(rules("[00:01.000][00:02.000]A")).toEqual(["expand"]);
});
it("identifies omitted or unusable attachments without rejecting partial work", () => {
  expect(rules("[00:01.000]A\n[00:02.000][tr]lost")).toContain("orphan");
  expect(rules("[00:01.000]A\n[00:01.000][tt]<-1,0>")).toContain("syntax");
  expect(rules("[00:01.000]A\n[00:01.000][fu]<x,0,2>")).toContain("ruby");
  expect(rules("A\n[dots]1,-1")).not.toContain("syntax");
});
