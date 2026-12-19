import { render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Screensaver from "./page";

afterEach(() => vi.unstubAllGlobals());

function loadPage(response: Response) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
  return Screensaver({ searchParams: Promise.resolve({}) });
}

it("does not mount a sketch when all verse lines are blank", async () => {
  const page = await loadPage(
    Response.json({ entries: {}, verses: [{ text: " \n\u3000" }] }),
  );
  const { container } = render(page);
  expect(container.textContent).toBe("No verses to display.");
});

it("does not mistake an API failure for an empty selection", async () => {
  await expect(
    loadPage(Response.json({ message: "Unavailable" }, { status: 503 })),
  ).rejects.toThrow("503");
});
