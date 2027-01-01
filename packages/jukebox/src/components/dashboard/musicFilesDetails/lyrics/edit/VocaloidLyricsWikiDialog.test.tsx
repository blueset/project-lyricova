import "@testing-library/jest-dom/vitest";
import { ApolloLink } from "@apollo/client";
import { MockedProvider } from "@apollo/client/testing/react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { of } from "rxjs";
import { afterEach, expect, it, vi } from "vitest";
import VocaloidLyricsWikiDialog from "./VocaloidLyricsWikiDialog";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("searches by the track title and copies only the chosen translation", async () => {
  const user = userEvent.setup();
  const clipboard = vi.spyOn(navigator.clipboard, "writeText");
  const link = new ApolloLink(({ operationName, variables }) => {
    if (operationName === "SearchVocaloidLyricsWiki") {
      expect(variables).toEqual({ keyword: "Example" });
      return of({
        data: {
          vocaloidLyricsWikiSearch: [
            {
              id: 42,
              title: "Example song",
              url: "https://vocaloidlyrics.miraheze.org/wiki/Example_song",
            },
          ],
        },
      });
    }
    expect(operationName).toBe("VocaloidLyricsWikiArticle");
    expect(variables).toEqual({ id: 42 });
    return of({
      data: {
        vocaloidLyricsWikiArticle: [
          {
            kind: "ORIGINAL",
            label: "Japanese",
            version: "Original version",
            text: "Example original",
            credits: ["A. Writer"],
            terms: ["Song notice"],
          },
          {
            kind: "TRANSLATION",
            label: "English",
            version: "Original version",
            text: "Example translation",
            credits: ["T. Writer"],
            terms: ["Translation notice"],
          },
        ],
      },
    });
  });
  render(
    <MockedProvider link={link}>
      <VocaloidLyricsWikiDialog
        isOpen
        toggleOpen={() => {}}
        keyword="Example"
      />
    </MockedProvider>,
  );

  expect(screen.getByRole("textbox", { name: "Keyword" })).toHaveValue(
    "Example",
  );
  await user.click(screen.getByRole("button", { name: "Search" }));
  await user.click(await screen.findByRole("button", { name: "Example song" }));
  const entry = await screen.findByRole("article", {
    name: /English.*Translation/i,
  });
  await user.click(within(entry).getByRole("button", { name: /credits/i }));
  expect(
    within(entry).getByRole("region", { name: "Credits" }),
  ).toHaveTextContent("T. Writer");
  await user.click(within(entry).getByRole("button", { name: /terms/i }));
  expect(
    within(entry).getByRole("region", { name: "Terms" }),
  ).toHaveTextContent("Translation notice");
  await user.click(
    within(entry).getByRole("button", { name: /copy English/i }),
  );
  expect(clipboard).toHaveBeenCalledExactlyOnceWith("Example translation");
});
