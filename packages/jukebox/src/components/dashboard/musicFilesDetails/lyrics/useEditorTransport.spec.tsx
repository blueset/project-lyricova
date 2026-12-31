import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useEditorTransport } from "./useEditorTransport";
it("restores an absolute position without applying the rate or leaking across files", () => {
  const { result, rerender } = renderHook(
    (id: number) => useEditorTransport(id),
    { initialProps: 12 },
  );
  result.current.leave({ fileId: 12, seconds: 20, rate: 0.5 });
  expect(result.current.restore(30)).toEqual({
    fileId: 12,
    seconds: 20,
    rate: 0.5,
  });
  expect(result.current.restore(10)?.seconds).toBe(10);
  rerender(13);
  expect(result.current.restore(30)).toBeNull();
});
