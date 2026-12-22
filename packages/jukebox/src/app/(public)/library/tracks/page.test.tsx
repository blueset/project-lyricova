import { MockedProvider } from "@apollo/client/testing/react";
import { GetMusicFilesDocument } from "@lyricova/components/gql/graphql";
import { configureStore } from "@reduxjs/toolkit";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CurrentPlaylist from "@/components/public/CurrentPlaylist";
import playlist, { loadTracks } from "@/redux/public/playlist";
import LibraryTracks from "./page";

beforeEach(() => {
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(180);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(180);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function track(id: number) {
  return {
    __typename: "MusicFile" as const,
    id,
    trackName: `Title ${id}`,
    trackSortOrder: `Sort ${id}`,
    artistName: null,
    artistSortOrder: null,
    albumName: null,
    albumSortOrder: null,
    fileSize: 100,
    duration: 90,
    hasCover: false,
    hasLyrics: false,
  };
}

async function renderLibrary(count: number) {
  const edges = Array.from({ length: count }, (_, index) => ({
    node: track(index + 1),
  }));
  const mock = {
    request: { query: GetMusicFilesDocument },
    result: { data: { musicFiles: { edges } } },
    delay: 0,
  };
  render(
    <Provider store={configureStore({ reducer: { playlist } })}>
      <MockedProvider mocks={[mock]}>
        <LibraryTracks />
      </MockedProvider>
    </Provider>,
  );
  return screen.findByRole("button", { name: "Play all" });
}

it("disables playback for an empty library", async () => {
  expect(await renderLibrary(0)).toBeDisabled();
  expect(screen.getByRole("button", { name: "Shuffle all" })).toBeDisabled();
});

it("omits the scroll slider when the controls and tracks fit", async () => {
  expect(await renderLibrary(2)).toBeEnabled();
  expect(screen.queryByRole("slider")).not.toBeInTheDocument();
});

it("keeps titles visible when the slider is operated by keyboard", async () => {
  await renderLibrary(6);
  const slider = screen.getByRole("slider");
  fireEvent.keyDown(slider, { key: "ArrowDown" });
  expect(screen.getByText("Title 1")).toBeInTheDocument();
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  expect(slider).toHaveAccessibleName("Scroll through tracks");
  expect(slider).toHaveAttribute("aria-valuemax", "240");
});

it("restores titles when a pointer drag is cancelled", async () => {
  await renderLibrary(6);
  const slider = screen.getByRole("slider");
  // jsdom has no pointer capture.
  Object.assign(slider, { setPointerCapture: vi.fn() });
  fireEvent.pointerDown(slider);
  expect(screen.getByText("Sort 1")).toBeInTheDocument();
  fireEvent.pointerCancel(slider);
  expect(screen.getByText("Title 1")).toBeInTheDocument();
});

it("gives repeated tracks distinct drag handles in the virtual queue", async () => {
  const store = configureStore({ reducer: { playlist } });
  const song = track(1);
  store.dispatch(loadTracks([song, track(2), song]));
  const { container } = render(
    <Provider store={store}>
      <MockedProvider>
        <CurrentPlaylist />
      </MockedProvider>
    </Provider>,
  );
  expect(await screen.findAllByText("Title 1")).toHaveLength(2);
  const handles = container.querySelectorAll(
    "[data-rfd-drag-handle-draggable-id]",
  );
  const ids = Array.from(handles, (handle) =>
    handle.getAttribute("data-rfd-drag-handle-draggable-id"),
  );
  expect(new Set(ids).size).toBe(3);
});
