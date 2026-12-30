import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import { ReadingFixes } from "./readingFixes";

const { mutate, refetch, useQuery } = vi.hoisted(() => ({
  mutate: vi.fn(),
  refetch: vi.fn(),
  useQuery: vi.fn(),
}));
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ mutate }),
  useQuery,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const kimi = {
  text: "君",
  engineReading: "くん",
  reading: "きみ",
  contexts: [] as string[],
  songs: 38,
  totalSongs: 42,
  listed: true,
  enabled: true,
};

function show(...furiganaFixes: (typeof kimi)[]) {
  useQuery.mockReturnValue({ data: { furiganaFixes }, refetch });
  render(<ReadingFixes />);
}

it("shows what each fix changes, where, and how many songs agree", () => {
  show(
    kimi,
    {
      ...kimi,
      text: "明日",
      engineReading: "あした",
      reading: "あす",
      contexts: ["に", "へ", "\n"],
      songs: 14,
      totalSongs: 54,
    },
    {
      ...kimi,
      text: "運命",
      engineReading: "うんめい",
      reading: "さだめ",
      songs: 3,
      totalSongs: 4,
      listed: false,
      enabled: false,
    },
  );

  const [, ...rows] = screen.getAllByRole("row");
  const cells = rows.map((row) =>
    within(row)
      .getAllByRole("cell")
      .map((cell) => cell.textContent)
      .slice(0, 5),
  );
  expect(cells).toEqual([
    ["君", "くん", "きみ", "Anywhere", "38 of 42"],
    ["明日", "あした", "あす", "Before に, へ, or a line end", "14 of 54"],
    ["運命", "うんめい", "さだめNot in dictionary", "Anywhere", "3 of 4"],
  ]);
  expect(screen.getByText("2 of 3 fixes on")).toBeVisible();
  expect(screen.getByRole("switch", { name: "Read 君 as きみ" })).toBeChecked();
  expect(
    screen.getByRole("switch", { name: "Read 運命 as さだめ" }),
  ).not.toBeChecked();
});

it("turns a fix off", async () => {
  mutate.mockResolvedValueOnce({ data: { setFuriganaFix: true } });
  show(kimi);
  await userEvent.click(screen.getByRole("switch"));
  expect(mutate).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      variables: {
        text: "君",
        engineReading: "くん",
        reading: "きみ",
        enabled: false,
      },
    }),
  );
  await waitFor(() => expect(refetch).toHaveBeenCalledOnce());
  expect(toast.error).not.toHaveBeenCalled();
});

it("says so when a fix could not be changed", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  mutate.mockRejectedValueOnce(new Error("Not authorized"));
  show(kimi);
  await userEvent.click(screen.getByRole("switch"));
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Not authorized"),
  );
});
