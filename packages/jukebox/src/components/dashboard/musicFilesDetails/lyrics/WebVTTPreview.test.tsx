import { render } from "@testing-library/react";
import { it, vi, expect } from "vitest";
import { useLyricsStore } from "./state/editorState";
import WebVTTPreview from "./WebVTTPreview";
it("releases the track URL on close", () => {
  const create = vi.fn(() => "blob:test"),
    revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = revoke;
    },
  );
  try {
    useLyricsStore
      .getState()
      .openDocument(1, { lrc: null, lrcx: "[00:01.00]A" });
    const view = render(<WebVTTPreview fileId={1} />);
    view.unmount();
    expect(revoke).toHaveBeenCalledWith("blob:test");
  } finally {
    vi.unstubAllGlobals();
  }
});
