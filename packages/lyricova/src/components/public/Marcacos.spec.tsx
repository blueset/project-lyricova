import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, render } from "@testing-library/react";
import Matter from "matter-js";
import { Path } from "opentype.js";
import { afterEach, expect, it, vi } from "vitest";
import Marcacos from "./Marcacos";

const fontBytes = readFileSync(
  resolve(import.meta.dirname, "../../../public/fonts/marcacosSans.ttf"),
);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mountVerse(text: string, language: string) {
  const response = Promise.withResolvers<Response>();
  const fetchFont = vi.fn<typeof fetch>().mockReturnValue(response.promise);
  vi.stubGlobal("fetch", fetchFont);
  const frames = new Map<number, FrameRequestCallback>();
  let nextId = 0;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    frames.set(++nextId, callback);
    return nextId;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
    frames.delete(id);
  });
  const tick = (time: number) => {
    const callbacks = [...frames.values()];
    frames.clear();
    for (const callback of callbacks) callback(time);
  };
  const measureText = vi.fn(() => ({
    actualBoundingBoxLeft: 2,
    actualBoundingBoxRight: 9,
    actualBoundingBoxAscent: 8,
    actualBoundingBoxDescent: 2,
    alphabeticBaseline: 0,
    emHeightAscent: 8,
    emHeightDescent: 2,
    fontBoundingBoxAscent: 8,
    fontBoundingBoxDescent: 2,
    hangingBaseline: 8,
    ideographicBaseline: -2,
    width: 11,
  }));
  const canvas = document.createElement("canvas");
  Object.defineProperties(canvas, {
    clientWidth: { value: 1280 },
    clientHeight: { value: 720 },
  });
  const fillRect = vi.fn();
  vi.spyOn(Path.prototype, "draw").mockImplementation(() => {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext");
  vi.mocked(HTMLCanvasElement.prototype.getContext, {
    partial: true,
  }).mockReturnValue({
    canvas,
    measureText,
    fillRect,
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    fillText() {},
    setTransform: vi.fn(),
  });
  const run = vi.spyOn(Matter.Runner, "run");
  const measured: string[] = [];
  const range = document.createRange();
  range.getBoundingClientRect = () => {
    measured.push(range.toString());
    return new DOMRect(range.startOffset * 10, 0, 10, 10);
  };
  vi.spyOn(document, "createRange").mockReturnValue(range);
  const verse = {
    id: 1,
    entryId: 1,
    text,
    language,
    isOriginal: true,
    isMain: true,
  };
  const onNewVerse = vi.fn();
  const view = render(
    <Marcacos entries={[]} verses={[verse]} onNewVerse={onNewVerse} />,
  );
  const load = (result = new Response(fontBytes)) =>
    act(async () => {
      response.resolve(result);
    });
  return {
    ...view,
    load,
    measured,
    measureText,
    onNewVerse,
    run,
    frames,
    tick,
    fillRect,
    fetchFont,
  };
}

it("uses the real C outline and stops the verse timer, drawing and physics on exit", async () => {
  vi.useFakeTimers();
  const rectangles = vi.spyOn(Matter.Bodies, "rectangle");
  const { onNewVerse, unmount, load, frames, tick } = mountVerse("C", "en");
  await load();
  // The active C can be reused from the background rather than created last.
  const active = rectangles.mock.results.findIndex(
    (result) => result.type === "return" && result.value.isStatic,
  );
  expect(rectangles.mock.calls[active]?.[3]).toBeCloseTo(47.808, 3);
  expect(onNewVerse).toHaveBeenCalledOnce();
  tick(16);
  expect(frames.size).toBe(1);

  unmount();
  vi.advanceTimersByTime(8000);
  expect(onNewVerse).toHaveBeenCalledOnce();
  expect(frames.size).toBe(0);
});

it("pulls distant letters back at a fixed rate on a 120 Hz display", async () => {
  vi.useFakeTimers();
  const engine = Matter.Engine.create();
  vi.spyOn(Matter.Engine, "create").mockReturnValue(engine);
  const { load, tick, fillRect, unmount } = mountVerse("C", "en");
  await load();
  const letter = engine.world.bodies.find((body) => !body.isStatic)!;
  Matter.Body.setPosition(letter, { x: -5000, y: 360 });
  for (let frame = 1; frame <= 60; frame++) {
    tick((frame * 1000) / 120);
  }
  expect(engine.timing.timestamp).toBeGreaterThan(450);
  expect(engine.timing.timestamp).toBeLessThan(550);
  expect(letter.position.x).toBeGreaterThan(-5000);
  expect(fillRect.mock.calls.length).toBeGreaterThan(25);
  expect(fillRect.mock.calls.length).toBeLessThan(35);
  unmount();
});

it("keeps supported supplementary glyphs and falls back only for missing ones", async () => {
  const rectangles = vi.spyOn(Matter.Bodies, "rectangle");
  const { measured, measureText, load } = mountVerse("😀 𠮷C", "fr");
  await load();
  expect(measured).toEqual(["😀", "𠮷", "C"]);
  expect(measureText).toHaveBeenCalledExactlyOnceWith("😀");
  const invalid = rectangles.mock.calls.filter(
    ([x, y, w, h]) => ![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0,
  );
  expect(invalid).toEqual([]);
});

it("does not start a late sketch after navigating away during the font load", async () => {
  const { unmount, load, run, frames, fetchFont, onNewVerse } = mountVerse(
    "雨",
    "ja",
  );
  unmount();
  expect(fetchFont.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await load();
  expect(run).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
  expect(onNewVerse).not.toHaveBeenCalled();
});

it("remeasures the active line on resize without replacing bodies or resetting its timer", async () => {
  vi.useFakeTimers();
  const rectangles = vi.spyOn(Matter.Bodies, "rectangle");
  const { load, onNewVerse, measured, unmount } = mountVerse(
    "風と空\n雨",
    "ja",
  );
  await load();
  const count = rectangles.mock.calls.length;
  vi.advanceTimersByTime(3000);
  window.dispatchEvent(new Event("resize"));
  expect(measured.join("")).toBe("風と空風と空");
  expect(rectangles).toHaveBeenCalledTimes(count);
  expect(onNewVerse).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(4000);
  expect(measured.join("")).toBe("風と空風と空雨");
  unmount();
});

it("reports font failures without starting the physics loop", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { getByRole, load, run } = mountVerse("空", "ja");
  await load(new Response(null, { status: 503 }));
  expect(getByRole("alert").textContent).toContain("Marcacos");
  expect(log).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ message: expect.stringContaining("503") }),
  );
  expect(run).not.toHaveBeenCalled();
});
