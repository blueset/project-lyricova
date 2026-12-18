import { describe, expect, it } from "vitest";
import { createStrokeScene, synchronizeStrokeScene } from "./stroke";

function strokeLine() {
  const svg = "http://www.w3.org/2000/svg";
  const text = document.createElementNS(svg, "text");
  const [first, second] = ["A", "B"].map((letter) => {
    const span = document.createElementNS(svg, "tspan");
    span.classList.add("char");
    span.textContent = letter;
    text.append(span);
    return span;
  });
  return { scene: createStrokeScene(text), first, second };
}

describe("synchronizeStrokeScene", () => {
  it("seeks the staggered characters of just this line from the media clock", () => {
    const { scene, first, second } = strokeLine();
    const other = strokeLine();

    synchronizeStrokeScene(
      scene,
      {
        currentTime: 10.3,
        duration: 20,
        playbackRate: 1.5,
        state: "playing",
      },
      10,
      false,
    );

    expect(scene.isPaused()).toBe(true);
    expect(scene.getPlaySpeed()).toBe(1.5);
    expect(scene.getTime()).toBeCloseTo(0.3);
    expect(first.style.fillOpacity).toBe("1");
    expect(Number(second.style.fillOpacity)).toBeGreaterThan(0);
    expect(Number(second.style.fillOpacity)).toBeLessThan(1);
    expect(other.first.style.fillOpacity).toBe("");
  });

  it("reveals the last character on completion without starting playback", () => {
    const { scene, second } = strokeLine();

    synchronizeStrokeScene(
      scene,
      {
        currentTime: 30,
        duration: 30,
        playbackRate: 1,
        state: "paused",
      },
      20,
      true,
    );

    expect(scene.isPaused()).toBe(true);
    expect(scene.getTime()).toBe(scene.getDuration());
    expect(second.style.fillOpacity).toBe("1");
  });
});
