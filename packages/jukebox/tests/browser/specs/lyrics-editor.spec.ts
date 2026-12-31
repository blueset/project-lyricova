import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  const data = Buffer.alloc(44 + 8000 * 8);
  data.write("RIFF");
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(8000, 24);
  data.writeUInt32LE(8000, 28);
  data.writeUInt16LE(1, 32);
  data.writeUInt16LE(8, 34);
  data.write("data", 36);
  data.writeUInt32LE(data.length - 44, 40);
  data.fill(128, 44);
  await page.route("**/api/files/1/file", (route) =>
    route.fulfill({ body: data, contentType: "audio/wav" }),
  );
  page.on("pageerror", (error) => console.error(error.message));
});

test("renders valid native subtitle cues and preserves the intended playback source @smoke", async ({
  page,
}) => {
  await page.goto("/editor.html");
  const track = page.locator("video track");
  await expect(track).toHaveCount(1);
  await expect
    .poll(() =>
      track.evaluate((element: HTMLTrackElement) =>
        Array.from(element.track.cues ?? [], (cue) => [
          cue.startTime,
          cue.endTime,
          (cue as VTTCue).text.includes("Hello"),
        ]),
      ),
    )
    .toEqual([
      [1, 1.5, true],
      [1.5, 4, true],
      [4, 8, false],
    ]);
  await page.getByRole("tab", { name: "Edit Plain" }).click();
  await page.locator("#lyrics-source").fill("Edited plain");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Reopen" })).toBeVisible();
  await page.getByRole("button", { name: "Reopen" }).click();
  await page.getByRole("tab", { name: "Edit Plain" }).click();
  await expect(page.locator("#lyrics-source")).toHaveValue("Edited plain");
  await page.getByRole("tab", { name: "Edit", exact: true }).click();
  await expect(page.locator("#lyrics-source")).toHaveValue(/Hello/);
});

test("reviews a split, merges it back and preserves the role and absolute taps", async ({
  page,
}) => {
  await page.goto("/editor.html?feedback=on");
  const tab = (name: string) =>
    page.getByRole("tab", { name, exact: true }).click();
  const source = page.locator("#lyrics-source");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await tab("Edit");
  await source.fill(
    "[00:01.000]ABC\n[00:01.000][tags]1000,1500,2000,2500\n[00:01.000][tt]<0,0><500,1><1000,2><1500,3>\n[00:01.000][dots]1,1,1,-1\n[00:01.000][meta:role]2",
  );
  await tab("Inline Tagging");
  await page
    .getByRole("region", { name: "Inline tagging" })
    .getByText("B", { exact: true })
    .click();
  await button("Split here");
  await button("Apply changes");
  await tab("Edit");
  await expect(source).toHaveValue(/\[00:01\.500\]\[tags\]1500,2000,2500/);
  await tab("Inline Tagging");
  await button("Merge with next");
  await button("Apply changes");
  await tab("Edit");
  await expect(source).toHaveValue(/\[tags\]1000,1500,2000,2500/);
  await button("Save");
  await button("Reopen");
  await tab("Edit");
  await expect(source).toHaveValue(/\[meta:role\]2/);
});

for (const mode of ["on", "off", "stalled"]) {
  test(`records ordered gestures with feedback ${mode}`, async ({ page }) => {
    await page.goto("/editor.html?feedback=" + mode);
    await page.getByRole("tab", { name: "Inline Tagging" }).click();
    const surface = page.getByRole("region", { name: "Inline tagging" });
    await surface.focus();
    await expect(page.getByRole("slider")).toBeEnabled();
    await page.evaluate((mode) => {
      const raf = window.requestAnimationFrame.bind(window);
      document.addEventListener(
        "resume-feedback",
        () => {
          window.requestAnimationFrame = raf;
        },
        { once: true },
      );
      if (mode === "off") window.requestAnimationFrame = () => 0;
      if (mode === "stalled")
        window.requestAnimationFrame = (callback) =>
          window.setTimeout(() => raf(callback), 1000);
    }, mode);
    await page.keyboard.press("Control+Enter");
    await expect(page.getByText(/Space: record/)).toBeVisible();
    await surface.evaluate((el) => {
      for (const [type, time] of [
        ["keydown", 2.2],
        ["keyup", 2.3],
        ["keydown", 2.7],
        ["keyup", 3.2],
      ] as const) {
        const key = new KeyboardEvent(type, {
          key: " ",
          code: "Space",
          bubbles: true,
          cancelable: true,
        });
        Object.defineProperty(key, "timeStamp", { value: time * 1000 });
        el.dispatchEvent(key);
      }
    });
    const recorded = await page.evaluate(() =>
      Reflect.get(window, "editorEdges"),
    );
    expect(recorded).toEqual([
      [0, 0, 0, "keydown", 2000],
      [0, 1, 0, "keydown", 2500],
      [0, 2, 0, "keyup", 3000],
    ]);
    await page.evaluate(() =>
      document.dispatchEvent(new Event("resume-feedback")),
    );
    if (mode === "on") {
      await page.keyboard.press("Backspace");
      await page.reload();
      await page.getByRole("button", { name: "Recover draft" }).click();
      await page.getByRole("tab", { name: "Edit", exact: true }).click();
      await expect(page.locator("#lyrics-source")).toHaveValue(
        /\[tags\]2000,*\n/,
      );
      await expect(page.locator("#lyrics-source")).not.toHaveValue(/2500|3000/);
    } else {
      await page.keyboard.press("Control+Enter");
      await page.getByRole("tab", { name: "Edit", exact: true }).focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("#lyrics-source")).toHaveValue(
        /\[tags\]2000,2500,3000/,
      );
    }
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("button", { name: "Reopen" })).toBeVisible();
  });
}
