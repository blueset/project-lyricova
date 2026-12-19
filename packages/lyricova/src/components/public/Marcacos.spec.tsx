import { render } from "@testing-library/react";
import Matter from "matter-js";
import { afterEach, expect, it, vi } from "vitest";
import Marcacos from "./Marcacos";

const { remove, textBounds, measureText } = vi.hoisted(() => ({
  remove: vi.fn(),
  textBounds: vi.fn((char: string) =>
    char === "😀"
      ? { x: Infinity, y: Infinity, w: 0, h: -Infinity }
      : { x: 1, y: -8, w: 6, h: 9 },
  ),
  measureText: vi.fn(() => ({
    actualBoundingBoxLeft: 2,
    actualBoundingBoxRight: 9,
    actualBoundingBoxAscent: 8,
    actualBoundingBoxDescent: 2,
  })),
}));

vi.mock("p5", () => ({
  default: class Sketch {
    width = 1280;
    height = 720;
    TWO_PI = 2 * Math.PI;
    min = Math.min;
    max = Math.max;
    floor = Math.floor;
    sin = Math.sin;
    cos = Math.cos;
    random = () => 0;
    loadFont = () => ({ textBounds });
    drawingContext = { measureText };
    push() {}
    pop() {}
    createCanvas() {}
    color() {}
    textFont() {}
    textSize() {}
    remove = remove;
    preload!: () => void;
    setup!: () => void;

    constructor(configure: (sketch: Sketch) => void) {
      configure(this);
      this.preload();
      this.setup();
    }
  },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function mountVerse(text: string, language: string) {
  const runner = Matter.Runner.create();
  vi.spyOn(Matter.Runner, "run").mockReturnValue(runner);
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
  const { unmount } = render(
    <Marcacos entries={[]} verses={[verse]} onNewVerse={onNewVerse} />,
  );
  return { measured, onNewVerse, runner, unmount };
}

it("measures C directly and stops both the verse timer and physics on exit", () => {
  vi.useFakeTimers();
  const stop = vi.spyOn(Matter.Runner, "stop");
  const { onNewVerse, runner, unmount } = mountVerse("C", "en");
  expect(textBounds).toHaveBeenCalledWith("C", 0, 0, 64);
  expect(onNewVerse).toHaveBeenCalledOnce();

  unmount();
  vi.advanceTimersByTime(8000);
  expect(onNewVerse).toHaveBeenCalledOnce();
  expect(stop).toHaveBeenCalledWith(runner);
  expect(remove).toHaveBeenCalledOnce();
});

it("keeps glyphs aligned and physics finite without a language-specific alphabet", () => {
  const rectangles = vi.spyOn(Matter.Bodies, "rectangle");
  const { measured } = mountVerse("😀 C", "fr");
  expect(measured).toEqual(["😀", "C"]);
  expect(measureText).toHaveBeenCalledExactlyOnceWith("😀");
  expect(textBounds.mock.calls.map(([char]) => char)).not.toContain(undefined);
  const invalid = rectangles.mock.calls.filter(
    ([x, y, w, h]) => ![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0,
  );
  expect(invalid).toEqual([]);
});
