import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Calendar } from "./calendar";

afterEach(cleanup);

it("keeps keyboard focus in a replacement month without selecting a date", async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  const calendar = (month: number) => (
    <Calendar
      autoFocus
      month={new Date(2024, month, 1)}
      mode="single"
      selected={new Date(2024, 1, 12)}
      today={new Date(2024, 1, 23)}
      disabled={new Date(2024, 3, 1)}
      onSelect={(date) => onSelect(date)}
    />
  );
  const { rerender } = render(calendar(1));
  expect(
    screen.getByRole("button", { name: /February 12th, 2024/ }),
  ).toHaveFocus();

  rerender(calendar(3));
  expect(screen.getByRole("button", { name: /April 2nd, 2024/ })).toHaveFocus();
  expect(onSelect).not.toHaveBeenCalled();
  await user.keyboard("{ArrowRight}{Enter}");
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(new Date(2024, 3, 3));
});
