import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  isLyricsDraftStale,
  loadLyricsDraft,
  lyricsDraftKey,
  LYRICS_DRAFT_VERSION,
  persistLyricsDraft,
} from "./lyricsDraft";

describe("lyrics draft storage", () => {
  beforeEach(() => {
    localStorage.clear();
  });
  it("keeps a v1 draft until its replacement has been stored", () => {
    const old = "lyricova.jukebox.lyricsDraft.v1.12";
    const base = { lrc: "A", lrcx: "A" };
    const original = JSON.stringify({
      version: 1,
      fileId: 12,
      lrc: "A",
      lrcx: "B\n[dots]1",
      baseLrc: "A",
      baseLrcx: "A",
      updatedAt: new Date().toISOString(),
    });
    localStorage.setItem(old, original);
    const draft = loadLyricsDraft(localStorage, 12)!;
    expect(draft.lrcx).toBe("B\n[dots]1");
    const full = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementationOnce(() => {
        throw new DOMException("Full", "QuotaExceededError");
      });
    try {
      expect(() => persistLyricsDraft(localStorage, 12, draft, base)).toThrow(
        "Full",
      );
      expect(localStorage.getItem(old)).toBe(original);
    } finally {
      full.mockRestore();
    }
    persistLyricsDraft(
      localStorage,
      12,
      { ...base, pendingTranslations: { en: "a\nb" } },
      base,
    );
    expect(loadLyricsDraft(localStorage, 12)?.pendingTranslations).toEqual({
      en: "a\nb",
    });
    expect(localStorage.getItem(old)).toBeNull();
  });

  it("isolates records by music file ID", () => {
    expect(lyricsDraftKey(12)).not.toBe(lyricsDraftKey(13));

    persistLyricsDraft(
      localStorage,
      12,
      { lrc: "draft", lrcx: "draft-x" },
      { lrc: "saved", lrcx: "saved-x" },
      new Date("2026-08-10T00:00:00Z"),
    );

    expect(loadLyricsDraft(localStorage, 12)).toMatchObject({
      fileId: 12,
      lrc: "draft",
      lrcx: "draft-x",
    });
    expect(loadLyricsDraft(localStorage, 13)).toBeNull();
  });

  it("removes the record when content returns to the saved baseline", () => {
    const base = { lrc: "saved", lrcx: "saved-x" };
    persistLyricsDraft(
      localStorage,
      12,
      { lrc: "draft", lrcx: "draft-x" },
      base,
    );

    expect(persistLyricsDraft(localStorage, 12, base, base)).toBeNull();
    expect(localStorage.getItem(lyricsDraftKey(12))).toBeNull();
  });

  it.each([
    "not-json",
    JSON.stringify({ version: LYRICS_DRAFT_VERSION + 1 }),
    JSON.stringify({
      version: LYRICS_DRAFT_VERSION,
      fileId: 99,
      baseLrc: "",
      baseLrcx: "",
      lrc: "draft",
      lrcx: "draft",
      updatedAt: "2026-08-10T00:00:00Z",
    }),
  ])("removes an invalid stored record", (serialized) => {
    localStorage.setItem(lyricsDraftKey(12), serialized);

    expect(loadLyricsDraft(localStorage, 12)).toBeNull();
    expect(localStorage.getItem(lyricsDraftKey(12))).toBeNull();
  });

  it("detects when the saved lyrics changed after drafting began", () => {
    const draft = persistLyricsDraft(
      localStorage,
      12,
      { lrc: "draft", lrcx: "draft-x" },
      { lrc: "old", lrcx: "old-x" },
    )!;

    expect(isLyricsDraftStale(draft, { lrc: "old", lrcx: "old-x" })).toBe(
      false,
    );
    expect(isLyricsDraftStale(draft, { lrc: "new", lrcx: "new-x" })).toBe(true);
  });
});
