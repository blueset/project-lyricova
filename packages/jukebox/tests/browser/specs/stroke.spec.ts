import { expect, test, type Page } from "@playwright/test";

async function seek(page: Page, time: number) {
  await page.locator("audio").evaluate((player: HTMLAudioElement, time) => {
    player.currentTime = time;
    player.dispatchEvent(new Event("seeked"));
  }, time);
}

test("seeks staggered SVG strokes from media time, including after a paused resize", async ({
  page,
}) => {
  await page.goto("/");
  const chars = page.locator("#svgText .char");
  await seek(page, 1.3);
  await expect(chars.first()).toHaveCSS("fill-opacity", "1");
  await expect(chars.last()).toHaveCSS("fill-opacity", "0.3");
  await expect(chars.last()).toHaveCSS("stroke-dashoffset", "140px");

  const oldAnimation = await chars
    .last()
    .evaluateHandle((el) => el.getAnimations()[0]);
  await page.setViewportSize({ width: 720, height: 600 });
  await expect
    .poll(() => oldAnimation.evaluate((a) => a.playState))
    .toBe("idle");
  await expect(chars.last()).toHaveCSS("fill-opacity", "0.3");

  await page.getByRole("button", { name: "rate-two" }).click();
  await page.getByRole("button", { name: "play", exact: true }).click();
  // Change only the media time. A second, wall-time animation would drift.
  await page.locator("audio").evaluate((player: HTMLAudioElement) => {
    player.currentTime = 1.2625;
  });
  await expect(chars.first()).toHaveCSS("fill-opacity", "0.75");
  await expect(chars.first()).toHaveCSS("stroke-opacity", "0.5");
  await expect(chars.last()).toHaveCSS("stroke-dashoffset", "245px");
  await page.getByRole("button", { name: "pause", exact: true }).click();
  await seek(page, 1);
  await expect(chars.first()).toHaveCSS("fill-opacity", "0");
  await expect(chars.last()).toHaveCSS("stroke-dashoffset", "700px");
});

test("shows static short and reduced-motion lines and reveals the entire final line", async ({
  page,
}) => {
  await page.goto("/");
  const text = page.locator("#svgText");
  const last = text.locator(".char").last();
  const animationCount = () =>
    text.evaluate((el) => el.getAnimations({ subtree: true }).length);
  await seek(page, 5);
  await expect(text).toHaveText("Short");
  await expect(last).toHaveCSS("fill-opacity", "1");
  expect(await animationCount()).toBe(0);

  await seek(page, 29.8);
  await expect(text).toHaveText("End");
  await expect(last).toHaveCSS("fill-opacity", "0");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(animationCount).toBe(0);
  await expect(last).toHaveCSS("fill-opacity", "1");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(last).toHaveCSS("fill-opacity", "0");
  await seek(page, 30);
  await expect(last).toHaveCSS("fill-opacity", "1");
  await expect(last).toHaveCSS("stroke-opacity", "0");
  await seek(page, 0);
  await expect(text).toHaveCount(0);
});
