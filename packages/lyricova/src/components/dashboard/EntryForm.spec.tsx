import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { EntryForm } from "./EntryForm";

const tag = { name: "Night", slug: "night", color: "#112233" };
const entry = {
  title: "Draft",
  creationDate: 0,
  tags: [tag],
  songs: [{ id: 9, name: "Linked title", artists: [] }],
  verses: [
    {
      id: 12,
      language: "en",
      text: "Verse",
      isMain: true,
      isOriginal: true,
      typingSequence: [],
    },
  ],
};
const data = { entry, tags: [tag] };
const mutate = vi.fn().mockResolvedValue({});

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ mutate }),
  useQuery: () => ({ data }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/app/(private)/dashboard/NavHeader", () => ({
  NavHeader: () => null,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("populates a draft without saving and keeps selected tags on Enter", async () => {
  const user = userEvent.setup();
  render(<EntryForm id={4} />);
  const title = screen.getByLabelText("Title");
  await user.click(screen.getByRole("button", { name: "Populate" }));
  expect(title).toHaveValue("Linked title");
  expect(mutate).not.toHaveBeenCalled();

  await user.type(title, " edited{Enter}");
  await waitFor(() => expect(mutate).toHaveBeenCalledOnce());
  expect(mutate.mock.calls[0][0].variables.data).toMatchObject({
    title: "Linked title edited",
    tagSlugs: ["night"],
    songIds: [9],
  });
});

it("keeps empty song selectors distinct and prevents an incomplete Populate", async () => {
  const user = userEvent.setup();
  render(<EntryForm />);
  const add = screen.getByRole("button", { name: "Add song" });
  await user.click(add);
  await user.click(add);
  expect(screen.getAllByText(/Select Linked song/)).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Populate" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Create" }));
  expect(
    await screen.findAllByText("Song entity must be selected"),
  ).toHaveLength(2);
  expect(mutate).not.toHaveBeenCalled();
});

it("reports an empty verse list and clears the group error when corrected", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const user = userEvent.setup();
  render(<EntryForm />);
  const create = screen.getByRole("button", { name: "Create" });
  await user.type(screen.getByLabelText("Title"), "Draft");
  await user.click(create);
  expect(
    await screen.findByText("At least one verse is required"),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Add verse" }));
  await waitFor(() =>
    expect(screen.queryByText(/At least one verse/)).toBeNull(),
  );
  expect(screen.queryByText("Text is required")).toBeNull();
  await user.type(screen.getByPlaceholderText("Language"), "en");
  await user.type(screen.getByPlaceholderText("Text"), "Line");
  const main = screen.getByRole("button", { name: "Toggle main verse" });
  await user.click(main);
  await user.click(create);
  expect(await screen.findByText(/one main verse/)).toBeVisible();
  await user.click(main);
  await waitFor(() => expect(screen.queryByText(/one main verse/)).toBeNull());
  expect(mutate).not.toHaveBeenCalled();
});
