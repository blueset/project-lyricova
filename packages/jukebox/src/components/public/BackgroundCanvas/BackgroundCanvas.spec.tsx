import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { createColor } from "colorthief";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PresentationWindowProvider } from "../../../hooks/usePresentationWindow";
import { BackgroundCanvas } from "./BackgroundCanvas";

vi.mock("../../../hooks/usePlayerState", () => ({
  usePlayerState: () => null,
}));

vi.mock("next/dynamic", () => ({
  default: () => () => null,
}));

function captureCovers() {
  const covers: HTMLImageElement[] = [];
  const pixel: ImageData = {
    width: 1,
    height: 1,
    colorSpace: "srgb",
    data: new Uint8ClampedArray([255, 0, 0, 255]),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext");
  vi.mocked(HTMLCanvasElement.prototype.getContext, {
    partial: true,
  }).mockImplementation((type) =>
    type === "2d" ? { drawImage() {}, getImageData: () => pixel } : null,
  );
  vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(
    function (this: HTMLImageElement) {
      Object.defineProperties(this, {
        naturalWidth: { value: pixel.width },
        naturalHeight: { value: pixel.height },
      });
      covers.push(this);
    },
  );
  return { covers, hue: String(createColor(255, 0, 0, 1).oklch().h) };
}

describe("BackgroundCanvas", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.style.removeProperty("--brand-hue");
  });

  it("samples covers in Color Thief's window but themes the presentation document", async () => {
    const { covers, hue } = captureCovers();
    const presentationDocument =
      document.implementation.createHTMLDocument("PiP");
    presentationDocument.body.style.setProperty("--brand-hue", "120");
    document.body.style.setProperty("--brand-hue", "240");
    const presentationWindow = {
      document: presentationDocument,
    } as unknown as Window;

    const playerRef = { current: document.createElement("audio") };
    const { rerender } = render(
      <PresentationWindowProvider value={presentationWindow}>
        <BackgroundCanvas coverUrl="cover.png" playerRef={playerRef} />
      </PresentationWindowProvider>,
    );
    expect(covers[0].ownerDocument).toBe(document);
    fireEvent.load(covers[0]);
    await waitFor(() =>
      expect(
        presentationDocument.body.style.getPropertyValue("--brand-hue"),
      ).toBe(hue),
    );
    expect(document.body.style.getPropertyValue("--brand-hue")).toBe("240");

    rerender(
      <PresentationWindowProvider value={presentationWindow}>
        <BackgroundCanvas textureUrl="texture.png" playerRef={playerRef} />
      </PresentationWindowProvider>,
    );

    await waitFor(() =>
      expect(
        presentationDocument.body.style.getPropertyValue("--brand-hue"),
      ).toBe(""),
    );
    expect(document.body.style.getPropertyValue("--brand-hue")).toBe("240");
  });

  it("ignores a late cover failure after a track change", async () => {
    const { covers, hue } = captureCovers();
    const playerRef = { current: document.createElement("audio") };
    const { rerender } = render(
      <BackgroundCanvas coverUrl="slow.png" playerRef={playerRef} />,
    );
    rerender(<BackgroundCanvas coverUrl="next.png" playerRef={playerRef} />);
    fireEvent.load(covers[1]);
    const style = document.body.style;
    await waitFor(() =>
      expect(style.getPropertyValue("--brand-hue")).toBe(hue),
    );
    await act(async () => {
      fireEvent.error(covers[0]);
    });
    expect(style.getPropertyValue("--brand-hue")).toBe(hue);
  });
});
