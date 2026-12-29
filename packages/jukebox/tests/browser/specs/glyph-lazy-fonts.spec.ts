import { expect, test } from "@playwright/test";

const FULL_VF = "source-han-sans-vf-otf";

test.beforeEach(async ({ page }) => {
  await page.goto("/glyph.html");
  await page.waitForFunction(() => Boolean(window.__glyph));
});

test("subsets the entire CJK repertoire only when needed and caches it across reloads", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/test-fonts\/(source-han|plangothic)/.test(path)) {
      requests.push(`${request.method()} ${path}`);
    }
  });
  const latin = await page.evaluate(() =>
    window.__glyph.prepareText("Hello world"),
  );
  expect(latin.fontManifestIds).toEqual(["inter-variable-ttf"]);
  expect(requests).toEqual([]);
  const japanese = await page.evaluate(() =>
    window.__glyph.prepareText("桜あア\n简體한"),
  );
  expect(japanese.fontManifestIds).toEqual([FULL_VF]);
  expect(japanese.missing).toEqual([]);
  expect(requests).toEqual([`POST /test-fonts/${FULL_VF}/subset`]);
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (await (await caches.open("lyricova-glyph-subsets-v1")).keys())
            .length,
      ),
    )
    .toBe(1);

  await page.reload();
  await page.waitForFunction(() => Boolean(window.__glyph));
  const replay = await page.evaluate(() =>
    window.__glyph.prepareText("한體简アあ桜桜"),
  );
  expect(replay.missing).toEqual([]);
  expect(requests).toHaveLength(1);
  const changed = await page.evaluate(() => window.__glyph.prepareText("桜夜"));
  expect(changed.missing).toEqual([]);
  expect(changed.fontCount).toBe(replay.fontCount);
  expect(requests).toHaveLength(2);
});

test("matches full-font metrics, positioning and outlines after glyph renumbering", async ({
  page,
}) => {
  const text = "か\u3099한骨直令海桜あア简體한𠢕倦\u{e0100}";
  const subset = await page.evaluate(
    (value) => window.__glyph.prepareText(value),
    text,
  );
  expect(subset.fontManifestIds).toEqual([FULL_VF]);
  for (const language of ["ja", "zh-Hans", "zh-Hant", "ko"]) {
    const shape = (source: string | number) =>
      page.evaluate(
        ({ text, language, source }) =>
          window.__glyph.shapeWithOutlines(text, language, source),
        { text, language, source },
      );
    const actual = await shape(subset.fontIds[0]);
    expect(actual.missing).toEqual([]);
    expect(actual).toEqual(await shape(FULL_VF));
  }
});

test("selects each dedicated script fallback", async ({ page }) => {
  const samples = [
    ["วันนี้อากาศดี", "noto-sans-thai-looped-vf-ttf"],
    ["ສະບາຍດີ", "noto-sans-lao-looped-vf-ttf"],
    ["नमस्ते", "noto-sans-devanagari-vf-ttf"],
    ["שלום", "noto-sans-hebrew-vf-ttf"],
    ["مرحبا", "noto-sans-arabic-vf-ttf"],
  ] as const;

  for (const [text, expectedFont] of samples) {
    const selection = await page.evaluate(
      (value) => window.__glyph.prepareText(value),
      text,
    );
    expect(selection.fontManifestIds).toEqual([expectedFont]);
  }

  const loaded = (
    await page.evaluate(() => window.__glyph.payloads())
  ).loadedFonts.map((font) => font.id);
  for (const [, expectedFont] of samples) {
    expect(loaded).toContain(expectedFont);
  }
});

test("uses PlanGothic only for Han extensions Source Han misses", async ({
  page,
}) => {
  const samples = [
    ["𠀀", "plangothic-p1-regular-ttf"],
    ["𰀀", "plangothic-p2-regular-ttf"],
  ] as const;

  for (const [text, expectedFont] of samples) {
    const selection = await page.evaluate(
      (value) => window.__glyph.prepareText(value),
      text,
    );
    expect(selection.fontManifestIds).toEqual([expectedFont]);

    expect(selection.missing).toEqual([]);
    expect(selection.clusters).toBeGreaterThan(0);
  }
});
