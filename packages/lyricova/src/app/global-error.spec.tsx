import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import GlobalError from "./global-error";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("offers a full reload only on request when a page chunk fails", () => {
  const reload = vi.fn();
  vi.stubGlobal("location", { reload });
  const error = new Error("Failed to load chunk");
  error.name = "ChunkLoadError";
  render(<GlobalError error={error} reset={vi.fn()} />, {
    container: document,
  });

  expect(reload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Reload page" }));
  expect(reload).toHaveBeenCalledOnce();
});

it("keeps unrelated failures on the standard error page", () => {
  render(
    <GlobalError error={new Error("Unexpected failure")} reset={vi.fn()} />,
    {
      container: document,
    },
  );

  expect(screen.getByText(/Application error/i)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Reload page" })).toBeNull();
});
