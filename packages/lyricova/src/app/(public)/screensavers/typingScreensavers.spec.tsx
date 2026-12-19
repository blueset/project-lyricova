import { act, render } from "@testing-library/react";
import gsap from "gsap";
import { afterEach, expect, it, vi } from "vitest";
import TypingCenteredScreensaver from "./centered/screensaver";
import TypingStackedScreensaver from "./stacked/screensaver";
import type { ScreensaverProps } from "./screensaverData";

const props: ScreensaverProps = {
  entries: [
    {
      title: "Sample",
      producersName: "Studio",
      vocalistsName: "Guest",
      authorId: 1,
      pulses: [],
      tags: [],
      songs: [],
      verses: [],
    },
  ],
  verses: [
    {
      id: 1,
      entryId: 0,
      language: "ja",
      isOriginal: true,
      isMain: true,
      text: "A&B光",
      typingSequence: [
        [
          ["A&B", "A&B"],
          ["光", "ヒカリ"],
        ],
      ],
    },
  ],
};

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["centered", TypingCenteredScreensaver],
  ["stacked", TypingStackedScreensaver],
] as const)(
  "keeps typing after a verse loops and stops on unmount (%s)",
  (_, Screensaver) => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    const { container, unmount } = render(<Screensaver {...props} />);
    const target = container.querySelector(".typingLine .committed")!;
    const first = gsap.getTweensOf(target)[0].parent!;
    act(() => {
      first.progress(1);
    });

    const next = gsap.getTweensOf(target)[0].parent!;
    expect(next).not.toBe(first);
    act(() => {
      next.time(0.5);
    });
    expect(target.textContent).toBe("A&B");
    const typing = container.querySelector(".typingLine .typing");
    expect(typing?.textContent).toBe("ひ");

    unmount();
    expect(gsap.getTweensOf(target)).toHaveLength(0);
  },
);
