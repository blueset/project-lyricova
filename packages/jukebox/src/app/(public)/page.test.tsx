import "@testing-library/jest-dom/vitest";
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

afterEach(cleanup);

function renderPlayer(delay: number) {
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
  render(
    <Provider store={store}>
      <MockedProvider mocks={[{ request, result, delay }]}>
        <AppContext playerRef={{ current: document.createElement("audio") }}>
          <Index />
        </AppContext>
      </MockedProvider>
    </Provider>,
  );
  return store;
}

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
