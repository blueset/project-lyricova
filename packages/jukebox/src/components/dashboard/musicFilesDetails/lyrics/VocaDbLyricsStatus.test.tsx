import { it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import {
  ApolloClient,
  InMemoryCache,
  ApolloLink,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { VocaDbLyricsStatus } from "./VocaDbLyricsStatus";
import { useVocaDbLyrics } from "./useVocaDbLyrics";
function Status() {
  const provider = useVocaDbLyrics(7, true);
  return (
    <>
      <VocaDbLyricsStatus {...provider} />
      <span>{provider.snapshot?.entries[0]?.value}</span>
    </>
  );
}
it("publishes the refreshed list to all panels without importing it", async () => {
  const requests = vi.fn();
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((o) => {
          const refresh = operation.operationName === "RefreshVocaDBLyrics";
          requests(refresh);
          o.next({
            data: {
              [refresh ? "refreshVocaDBLyrics" : "vocaDBLyricsSnapshot"]: {
                __typename: "VocaDBLyricsSnapshot",
                requestedId: 7,
                provider: "VocaDB",
                sourceId: 7,
                fromOriginal: false,
                checkedAt: null,
                entries: [
                  {
                    __typename: "VocaDBLyricsEntry",
                    id: 1,
                    value: refresh ? "New" : "Old",
                    url: null,
                    source: null,
                    cultureCodes: [],
                    translationType: "Romanized",
                  },
                ],
              },
            },
          });
          o.complete();
        }),
    ),
  });
  render(
    <ApolloProvider client={client}>
      <Status />
      <Status />
    </ApolloProvider>,
  );
  expect(await screen.findAllByText("Old")).toHaveLength(2);
  fireEvent.click(
    screen.getAllByRole("button", { name: "Refresh lyrics only" })[0],
  );
  expect(await screen.findAllByText("New")).toHaveLength(2);
  expect(requests.mock.calls.filter(([refresh]) => refresh)).toHaveLength(1);
});
