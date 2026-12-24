import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AppContext } from "../../AppContext";
import { LyricsVirtualizer } from "./LyricsVirtualizer";

vi.mock("./useContainerSize", () => ({
  useContainerSize: () => ({ width: 400, height: 200 }),
}));
vi.mock("./useRowMeasurement", () => ({
  useRowMeasurement: () => ({
    rowAccumulateHeight: [0, 100, 200, 300, 400, 500],
    rowRefHandler: () => () => {},
  }),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function setup(paused: boolean, followOnSeek = true) {
  vi.useFakeTimers();
  const audio = document.createElement("audio");
  Object.defineProperties(audio, {
    paused: { value: paused },
    readyState: { value: HTMLMediaElement.HAVE_ENOUGH_DATA },
    duration: { value: 20 },
  });
  audio.currentTime = 5;
  const rows = [0, 4, 8, 12, 16].map((position) => ({
    position,
    content: `Line ${position}`,
    attachments: {
      role: 0,
      minor: false,
      translations: {},
      translation: null,
      furigana: null,
      romaji: null,
      timeTag: null,
    },
  }));
  const view = render(
    <AppContext playerRef={{ current: audio }}>
      <LyricsVirtualizer
        rows={rows}
        align="start"
        alignAnchor={0.1}
        followOnSeek={followOnSeek}
        timingSegments={rows.map(({ position }, lineIndex) => ({
          lineIndex,
          start: Math.max(0, position - 0.6),
          end: position + 3,
        }))}
      >
        {({ row, onClick, top }) => (
          <div key={row.position} onClick={onClick} data-top={top}>
            {row.content}
          </div>
        )}
      </LyricsVirtualizer>
    </AppContext>,
  );
  const scroller = view.container.querySelector<HTMLDivElement>(
    "[data-active-scroll]",
  )!;
  const scroll = (top: number) => {
    scroller.scrollTop = top;
    fireEvent.scroll(scroller);
  };
  return {
    audio,
    scroller,
    scroll,
    line: (time: number) => view.getByText(`Line ${time}`),
  };
}

it.each([true, false])(
  "anchors an authored seek immediately (paused: %s)",
  (paused) => {
    const { audio, scroller, scroll, line } = setup(paused);
    scroll(170);
    expect(scroller.dataset.userScrolling).toBe("true");
    fireEvent.click(line(8));
    expect(audio.currentTime).toBe(8);
    expect(audio.paused).toBe(paused);
    expect(line(8).dataset.top).toBe("20");
    expect(scroller.scrollTop).toBe(200);
    expect(scroller.dataset.activeScroll).toBe("false");
    expect(scroller.dataset.userScrolling).toBe("false");
    fireEvent.seeking(audio);
    fireEvent.seeked(audio);
    expect(scroller.scrollTop).toBe(200);
    audio.currentTime = 12;
    fireEvent.timeUpdate(audio);
    expect(scroller.scrollTop).toBe(300);
  },
);

it("reanchors the same active line, rejects stale momentum and accepts a fresh scroll", () => {
  const { audio, scroller, scroll, line } = setup(true);
  scroll(155);
  act(() => vi.advanceTimersByTime(200));
  fireEvent.click(line(4));
  expect(audio.currentTime).toBe(4);
  fireEvent.scroll(scroller);
  const queued = new WheelEvent("wheel", { bubbles: true });
  Object.defineProperty(queued, "timeStamp", { value: 0 });
  fireEvent(scroller, queued);
  scroll(170);
  expect(scroller.scrollTop).toBe(100);
  const wheel = new WheelEvent("wheel", { bubbles: true });
  Object.defineProperty(wheel, "momentum", { value: true });
  fireEvent(scroller, wheel);
  scroll(180);
  scroll(190);
  expect(scroller.scrollTop).toBe(100);
  expect(scroller.dataset.activeScroll).toBe("false");
  fireEvent.wheel(scroller, { deltaY: 30 });
  scroll(130);
  expect(scroller.dataset.userScrolling).toBe("true");
  act(() => vi.advanceTimersByTime(4900));
  expect(scroller.scrollTop).toBe(130);
  fireEvent.click(line(4));
  expect(scroller.scrollTop).toBe(100);
  fireEvent.pointerDown(scroller);
  scroll(40);
  expect(scroller.dataset.activeScroll).toBe("true");
  fireEvent.click(line(0));
  expect(audio.currentTime).toBe(0);
  expect(scroller.scrollTop).toBe(0);
});

it("leaves the other layouts' manual override and zero-time behavior alone", () => {
  const { audio, scroller, scroll, line } = setup(true, false);
  scroll(150);
  fireEvent.click(line(0));
  expect(audio.currentTime).toBe(5);
  fireEvent.click(line(8));
  fireEvent.seeked(audio);
  expect(audio.currentTime).toBe(8);
  expect(scroller.scrollTop).toBe(150);
  expect(scroller.dataset.activeScroll).toBe("true");
});
