import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Entry } from "@/frontendUtils/restTypes";
import SearchClient from "./client";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(location.search),
}));
vi.mock("@/components/public/IndexHeader", () => ({ IndexHeader: () => null }));
vi.mock("@/components/public/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/public/listing/SingleEntry", () => ({
  SingleEntry: ({ entry }: { entry: Entry }) => <span>{entry.title}</span>,
}));

const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", request);
  history.replaceState(null, "", "/search");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  request.mockReset();
});

function typeQuery(value: string) {
  fireEvent.change(screen.getByRole("textbox"), { target: { value } });
}

async function debounce() {
  await act(() => vi.advanceTimersByTimeAsync(500));
}

it("keeps punctuation and Unicode intact in the URL and search request", async () => {
  request.mockResolvedValue(Response.json([{ id: 1, title: "Match" }]));
  render(<SearchClient />);
  const query = "A&B + C# 東京";
  typeQuery(query);
  await debounce();

  expect(new URLSearchParams(location.search).get("q")).toBe(query);
  expect(location.hash).toBe("");
  expect(request).toHaveBeenCalledOnce();
  const url = new URL(String(request.mock.calls[0][0]), location.href);
  expect(url.searchParams.get("query")).toBe(query);
  expect(screen.getByText("Match")).toBeTruthy();
});

it("discards late results after clearing and cancels pending work on exit", async () => {
  const slow = Promise.withResolvers<Response>();
  request.mockReturnValue(slow.promise);
  const { unmount } = render(<SearchClient />);
  typeQuery("slow");
  await debounce();
  typeQuery("");
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await act(async () => {
    slow.resolve(Response.json([{ id: 1, title: "Stale" }]));
  });
  expect(screen.queryByText("Stale")).toBeNull();

  typeQuery("next");
  unmount();
  await debounce();
  expect(request).toHaveBeenCalledOnce();
});

it("keeps a replacement search busy until its own response arrives", async () => {
  const first = Promise.withResolvers<Response>();
  const next = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise);
  history.replaceState(null, "", "/search?q=first");
  render(<SearchClient />);
  await debounce();
  typeQuery("next");
  await debounce();
  await act(async () => {
    first.resolve(Response.json([]));
  });
  expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  expect(screen.queryByText("No result found.")).toBeNull();
  await act(async () => {
    next.resolve(Response.json([]));
  });
  expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  expect(screen.getByText("No result found.")).toBeTruthy();
});

it("distinguishes failed searches from empty results", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  request.mockResolvedValue(
    Response.json({ message: "Offline" }, { status: 503 }),
  );
  render(<SearchClient />);
  typeQuery("unavailable");
  await debounce();
  expect(screen.getByRole("alert").textContent).toMatch(/failed/i);
  expect(screen.queryByText("No result found.")).toBeNull();
});
