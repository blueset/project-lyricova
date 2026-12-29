import { describe, expect, it, beforeEach } from "vitest";
import { createHash } from "node:crypto";

import { FONT_MANIFEST } from "./manifest.js";
import { __clearFontCacheForTests, loadFontById } from "./server.js";
import {
  __clearCoverageCacheForTests,
  coverageRangesFromFontBuffer,
  getFontCoverage,
  type CodepointRange,
} from "./coverage.js";

beforeEach(() => {
  __clearFontCacheForTests();
  __clearCoverageCacheForTests();
});

function inRanges(ranges: CodepointRange[], codepoint: number): boolean {
  return ranges.some(([start, end]) => codepoint >= start && codepoint <= end);
}

function coverageFor(
  id: string,
  fonts: { id: string; ranges: CodepointRange[] }[],
) {
  const font = fonts.find((f) => f.id === id);
  if (!font) throw new Error(`No coverage for ${id}`);
  return font.ranges;
}

const SCRIPT_SAMPLES: Record<string, string> = {
  "source-han-sans-vf-otf": "桜あア简体汉繁體漢한ㆼ䶶𠢕",
  "noto-sans-thai-looped-vf-ttf": "วันนี้อากาศดี",
  "noto-sans-lao-looped-vf-ttf": "ສະບາຍດີ",
  "noto-sans-devanagari-vf-ttf": "नमस्ते",
  "noto-sans-hebrew-vf-ttf": "שלום",
  "noto-sans-arabic-vf-ttf": "مرحبا",
};

const PLANGOTHIC_SAMPLES: Record<string, string> = {
  "plangothic-p1-regular-ttf": "𠀀",
  "plangothic-p2-regular-ttf": "𰀀",
};

describe("getFontCoverage", () => {
  it("reports coverage for every whitelisted font, in manifest order", async () => {
    const { payload } = await getFontCoverage();
    expect(payload.fonts.map((f) => f.id)).toEqual(
      FONT_MANIFEST.map((e) => e.id),
    );
  });

  it("produces sorted, non-overlapping, well-formed ranges for every font", async () => {
    const { payload } = await getFontCoverage();
    for (const font of payload.fonts) {
      expect(font.ranges.length).toBeGreaterThan(0);
      let previousEnd = Number.NEGATIVE_INFINITY;
      for (const [start, end] of font.ranges) {
        expect(start).toBeLessThanOrEqual(end);
        // Ascending and non-overlapping; adjacent ranges are merged, so a
        // gap of at least one code point must separate consecutive ranges.
        expect(start).toBeGreaterThan(previousEnd + 1);
        previousEnd = end;
      }
    }
  });

  it("exactly matches the coverage of the served font bytes", async () => {
    const { payload } = await getFontCoverage();
    for (const entry of FONT_MANIFEST) {
      const loaded = await loadFontById(entry.id);
      const fromBytes = coverageRangesFromFontBuffer(loaded!.buffer);
      const fromEndpoint = coverageFor(entry.id, payload.fonts);
      expect(fromEndpoint).toEqual(fromBytes);
    }
  });

  it("versions only subset sources and pins their actual binary digests", async () => {
    const { payload } = await getFontCoverage();
    for (const entry of FONT_MANIFEST) {
      const revision = payload.fonts.find(
        (f) => f.id === entry.id,
      )?.subsetRevision;
      if ("subsetSha256" in entry) {
        const loaded = await loadFontById(entry.id);
        expect(createHash("sha256").update(loaded!.buffer).digest("hex")).toBe(
          entry.subsetSha256,
        );
        expect(revision).toMatch(/^[a-f0-9]{64}$/);
      } else {
        expect(revision).toBeUndefined();
      }
    }
  });

  it("covers representative characters for every script fallback", async () => {
    const { payload } = await getFontCoverage();
    for (const [id, samples] of Object.entries(SCRIPT_SAMPLES)) {
      const ranges = coverageFor(id, payload.fonts);
      for (const ch of samples) {
        expect(inRanges(ranges, ch.codePointAt(0)!)).toBe(true);
      }
    }
  });

  it("covers Han extensions missing from every earlier CJK fallback", async () => {
    const { payload } = await getFontCoverage();
    const full = coverageFor("source-han-sans-vf-otf", payload.fonts);
    const p1 = coverageFor("plangothic-p1-regular-ttf", payload.fonts);

    for (const [id, samples] of Object.entries(PLANGOTHIC_SAMPLES)) {
      const ranges = coverageFor(id, payload.fonts);
      for (const ch of samples) {
        const codepoint = ch.codePointAt(0)!;
        expect(inRanges(ranges, codepoint)).toBe(true);
        expect(inRanges(full, codepoint)).toBe(false);
        if (id === "plangothic-p2-regular-ttf") {
          expect(inRanges(p1, codepoint)).toBe(false);
        }
      }
    }
  });

  it("memoizes a stable, content-derived ETag and parseable JSON", async () => {
    const first = await getFontCoverage();
    const second = await getFontCoverage();
    expect(second).toBe(first);
    expect(first.etag).toMatch(/^"[0-9a-f]{40}"$/);
    expect(JSON.parse(first.json)).toEqual(first.payload);
  });

  it("deduplicates concurrent cold computations", async () => {
    const [a, b, c] = await Promise.all([
      getFontCoverage(),
      getFontCoverage(),
      getFontCoverage(),
    ]);
    expect(a).toBe(b);
    expect(b).toBe(c);
  });
});
