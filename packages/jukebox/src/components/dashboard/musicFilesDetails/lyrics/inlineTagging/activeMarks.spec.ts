import { expect, it } from "vitest";
import { createMarkIndex } from "./activeMarks";
it("caches stable intervals, including zero, and refreshes edited rows on either side of a seek", () => {
  const idx = createMarkIndex();
  idx.replace(0, [0, 1]);
  idx.replace(1, [0.5, 2]);
  expect(idx.at(0).indices).toEqual([0]);
  const same = idx.at(0.5);
  expect(same.indices).toEqual([0, 1]);
  expect(idx.at(0.7)).toBe(same);
  expect(idx.at(1).indices).toEqual([1]);
  idx.replace(1, [0, 0.3]);
  expect(idx.at(0.1).indices).toEqual([0, 1]);
  expect(idx.at(0.99).indices).toEqual([0]);
});
