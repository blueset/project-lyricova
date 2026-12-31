import type { InlineTaggingCurrentLineState } from "../state/sliceTypes";

export function createMarkIndex() {
  const intervals = new Map<number, [number, number]>();
  let cached: InlineTaggingCurrentLineState | undefined;
  return {
    replace(row: number, times: readonly number[]) {
      cached = undefined;
      if (!times.length) intervals.delete(row);
      else intervals.set(row, [Math.min(...times), Math.max(...times)]);
    },
    at(t: number) {
      if (cached && cached.start <= t && t < cached.end) return cached;
      const range: InlineTaggingCurrentLineState = {
        start: -Infinity,
        end: Infinity,
        borderIndex: -1,
        indices: [],
      };
      for (const [index, [start, end]] of intervals) {
        if (start <= t && t < end) range.indices.push(index);
        if (end <= t) range.borderIndex = Math.max(range.borderIndex, index);
        for (const boundary of [start, end]) {
          if (boundary <= t) range.start = Math.max(range.start, boundary);
          else range.end = Math.min(range.end, boundary);
        }
      }
      cached = range;
      return range;
    },
  };
}
