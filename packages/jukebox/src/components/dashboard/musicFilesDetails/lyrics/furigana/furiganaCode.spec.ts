import { describe, expect, it } from "vitest";
import { codeToFuriganaGroups, furiganaGroupsToCode } from "./furiganaCode";

describe("furigana as code", () => {
  it.each([
    [
      "ボー;,カ;,,だい,す,",
      [["VO", "ボー"], ["CA", "カ"], "が", ["大", "だい"], ["好", "す"], "き"],
    ],
    // 𠮟 is a single character, but takes up two places in a string.
    ["しか,,ごえ", [["𠮟", "しか"], "り", ["声", "ごえ"]]],
  ] as [string, (string | [string, string])[]][])(
    "reads and writes %s",
    (furiganaText, groups) => {
      const baseText = groups
        .map((group) => (typeof group === "string" ? group : group[0]))
        .join("");
      expect(codeToFuriganaGroups(baseText, furiganaText)).toEqual(groups);
      expect(furiganaGroupsToCode(groups)).toEqual({ baseText, furiganaText });
    },
  );
});
