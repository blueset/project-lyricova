import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CountUpCard } from "./CountUpCard";

afterEach(cleanup);

describe("CountUpCard", () => {
  it("counts forward from the original date when months have different lengths", () => {
    const time = new Date(2013, 4, 20, 19, 41, 56).getTime();
    const card = (now: Date) => (
      <CountUpCard title="Project uptime" time={time} now={now} />
    );
    const { container, rerender } = render(
      card(new Date(2026, 11, 19, 21, 41, 19, 981)),
    );
    const counter = container.querySelector('[data-slot="card-title"]');
    expect(counter).toHaveTextContent("13Y6M29D 01:59:23");
    expect(screen.getByText("since May 20, 2013")).toBeVisible();

    rerender(card(new Date(2027, 4, 20, 19, 41, 56)));
    expect(counter).toHaveTextContent("14Y0M0D 00:00:00");
  });

  it("does not show a negative clock just before the end of a shorter month", () => {
    const { container } = render(
      <CountUpCard
        title="Project uptime"
        time={new Date(2026, 0, 31, 10, 15).getTime()}
        now={new Date(2026, 1, 28, 10, 14, 59)}
      />,
    );
    expect(
      container.querySelector('[data-slot="card-title"]'),
    ).toHaveTextContent("27D 23:59:59");
  });

  it("distinguishes a loading timestamp from epoch zero", () => {
    const now = new Date(0);
    const { container, rerender } = render(
      <CountUpCard title="Revamp dev time" now={now} />,
    );
    expect(screen.getByText("since ...")).toBeVisible();

    rerender(<CountUpCard title="Revamp dev time" now={now} time={0} />);
    expect(
      container.querySelector('[data-slot="card-title"]'),
    ).toHaveTextContent("0D 00:00:00");
    expect(screen.queryByText("since ...")).not.toBeInTheDocument();
  });
});
