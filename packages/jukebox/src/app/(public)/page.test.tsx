import "@testing-library/jest-dom/vitest";
import { InMemoryCache } from "@apollo/client";
import { MockedProvider } from "@apollo/client/testing/react";
import { LyricsDocument } from "@lyricova/components/gql/graphql";
import { configureStore } from "@reduxjs/toolkit";
import { act, cleanup, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, expect, it, vi } from "vitest";
import { AppContext } from "@/components/public/AppContext";
import display from "@/redux/public/display";
import playlist, {
  loadTracks,
  playTrack,
  removeTrack,
} from "@/redux/public/playlist";
import Index from "./page";

vi.mock("next/font/google", () => ({
  Google_Sans_Flex: () => ({ className: "font" }),
}));

const renderCanvas = vi.hoisted(() => vi.fn(() => null));
vi.mock("next/dynamic", () => ({ default: () => renderCanvas }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  renderCanvas.mockClear();
});

function renderPlayer(delay: number, cached = false) {
  const store = configureStore({ reducer: { playlist, display } });
  store.dispatch(
    loadTracks([
      {
        id: 31,
        trackName: "Song",
        artistName: null,
        albumName: null,
        trackSortOrder: null,
        artistSortOrder: null,
        albumSortOrder: null,
        duration: 30,
        fileSize: 1234,
        hasCover: false,
        hasLyrics: true,
      },
    ]),
  );
  store.dispatch(playTrack(0));
  const lyrics = {
    length: 30,
    quality: null,
    translationLanguages: ["en"],
    lines: [],
  };
  const request = { query: LyricsDocument, variables: { id: 31 } };
  const result = { data: { musicFile: { lyrics } } };
  const cache = new InMemoryCache();
  if (cached) cache.writeQuery({ ...request, data: result.data });
  render(
    <Provider store={store}>
      <MockedProvider cache={cache} mocks={[{ request, result, delay }]}>
        <AppContext playerRef={{ current: document.createElement("audio") }}>
          <Index />
        </AppContext>
      </MockedProvider>
    </Provider>,
  );
  return store;
}

it("defaults to Ringoll Canvas without saving a preference", () => {
  renderPlayer(0, true);
  expect(screen.getByRole("button", { name: "Ringoll Canvas" })).toBeVisible();
  expect(renderCanvas).toHaveBeenCalled();
  expect(localStorage.getItem("lyricovaPlayer.module")).toBeNull();
});

it("never mounts Canvas before restoring Focused, even with cached lyrics", () => {
  localStorage.setItem("lyricovaPlayer.module", JSON.stringify("focused"));
  renderPlayer(0, true);
  expect(screen.getByRole("button", { name: "Focused (Plain)" })).toBeVisible();
  expect(renderCanvas).not.toHaveBeenCalled();
  expect(localStorage.getItem("lyricovaPlayer.module")).toBe('"focused"');
});

it("stops loading immediately when the last track is removed mid-request", () => {
  const store = renderPlayer(Infinity);
  expect(screen.getByText("Loading...")).toBeVisible();
  act(() => {
    store.dispatch(removeTrack(0));
  });
  expect(screen.getByText("No track.")).toBeVisible();
});

it("hides completed lyrics and their language switch when the queue empties", async () => {
  const store = renderPlayer(0);
  expect(
    await screen.findByRole("button", { name: "Show translation" }),
  ).toBeVisible();
  act(() => {
    store.dispatch(removeTrack(0));
  });
  expect(screen.getByText("No track.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Show translation" })).toBeNull();
});
