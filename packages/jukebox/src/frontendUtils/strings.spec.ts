import { expect, it } from "vitest";
import { formatLyricsTimestamp } from "./strings";

it.each([
  [0, "00:00:00"],
  [90.7, "00:01:30"],
  [90061, "25:01:01"],
  [-3, "-00:00:03"],
  [undefined, "N/A"],
  [NaN, "N/A"],
] as const)(
  "formats lyric position %s as elapsed time",
  (seconds, expected) => {
    expect(formatLyricsTimestamp(seconds)).toBe(expected);
  },
);
