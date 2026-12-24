import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { FormProvider, useForm } from "react-hook-form";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SelectAlbumEntityBox } from "./SelectAlbumEntityBox";
import { SelectArtistEntityBox } from "./SelectArtistEntityBox";
import { SelectSongEntityBox } from "./SelectSongEntityBox";

const client = { query: vi.fn() };
const request = vi.fn<typeof fetch>();
const scrollIntoView = HTMLElement.prototype.scrollIntoView;
vi.mock("@apollo/client/react", () => ({ useApolloClient: () => client }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", request);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  HTMLElement.prototype.scrollIntoView = scrollIntoView;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function openPicker(Picker: typeof SelectAlbumEntityBox) {
  function Form() {
    const form = useForm({ defaultValues: { entity: null } });
    return (
      <FormProvider {...form}>
        <Picker form={form} fieldName="entity" labelName="Entity" />
      </FormProvider>
    );
  }
  const view = render(<Form />);
  fireEvent.click(screen.getByRole("combobox"));
  const input = screen.getByPlaceholderText(/Search for/);
  return {
    unmount: view.unmount,
    search: (value: string) => fireEvent.change(input, { target: { value } }),
  };
}

it.each([
  ["album", SelectAlbumEntityBox],
  ["artist", SelectArtistEntityBox],
  ["song", SelectSongEntityBox],
] as const)(
  "cancels a pending %s search when the row is removed",
  async (_, Picker) => {
    const { search, unmount } = openPicker(Picker);
    search("removed row");
    unmount();
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(client.query).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  },
);

it("keeps the latest suggestions when an older search finishes last", async () => {
  const local = Promise.withResolvers<unknown>();
  const remote = Promise.withResolvers<Response>();
  client.query.mockReturnValueOnce(local.promise).mockResolvedValueOnce({
    data: { searchSongs: [{ id: 1, name: "New song" }] },
  });
  request
    .mockReturnValueOnce(remote.promise)
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json(["New suggestion"]))
    .mockRejectedValueOnce(new Error("Offline"));
  const { search } = openPicker(SelectSongEntityBox);
  search("old");
  await act(() => vi.advanceTimersByTimeAsync(300));
  search("new");
  await act(() => vi.advanceTimersByTimeAsync(300));
  await act(async () => {
    local.resolve({ data: { searchSongs: [{ id: 2, name: "Old song" }] } });
    remote.resolve(Response.json(["Old suggestion"]));
  });
  expect(screen.getByText("New song (#1)")).toBeVisible();
  expect(screen.getByText("New suggestion")).toBeVisible();
  expect(screen.queryByText(/Old song|Old suggestion/)).toBeNull();
  search("");
  expect(screen.queryByText(/New song|New suggestion/)).toBeNull();
});

it("shows local matches independently and aborts both lookups on clear", async () => {
  const pending = Promise.withResolvers<string[]>();
  request.mockImplementation(async () => Response.json(await pending.promise));
  client.query.mockResolvedValue({
    data: { searchAlbums: [{ id: 3, name: "Local album" }] },
  });
  const { search } = openPicker(SelectAlbumEntityBox);
  search("a");
  await act(() => vi.advanceTimersByTimeAsync(200));
  search("album");
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(request).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(screen.getByText("Local album (#3)")).toBeVisible();
  expect(request).toHaveBeenCalledTimes(2);
  search("");
  for (const [, options] of request.mock.calls) {
    expect(options?.signal?.aborted).toBe(true);
  }
  await act(async () => pending.resolve(["Late suggestion"]));
  expect(screen.queryByText("Local album (#3)")).toBeNull();
  expect(screen.queryByText("Late suggestion")).toBeNull();
});
