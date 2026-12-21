import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { expect, it, vi } from "vitest";
import LyricsPanel from "./lyrics";

const mutate = vi.hoisted(() => vi.fn());
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ mutate }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./LyricsEditDialog", () => ({ default: () => null }));
vi.mock("./LyricsPreview", () => ({ default: () => null }));

it("does not report a failed lyrics removal as successful", async () => {
  const user = userEvent.setup();
  const refresh = vi.fn();
  mutate.mockResolvedValueOnce({ data: { removeLyrics: false } });
  render(
    <LyricsPanel
      fileId={4}
      title="Example"
      artists="Artist"
      duration={10}
      refresh={refresh}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Remove" }));
  await user.click(screen.getByRole("button", { name: "Confirm removal" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  expect(toast.success).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});
