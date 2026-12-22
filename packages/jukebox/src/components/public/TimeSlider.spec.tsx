import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { TimeSlider } from "./TimeSlider";

it("keeps following the media clock after a keyboard seek", async () => {
  const user = userEvent.setup();
  const audio = document.createElement("audio");
  Object.defineProperty(audio, "duration", { value: 30 });
  render(
    <TimeSlider
      playerRef={{ current: audio }}
      disabled={false}
      isCollapsed={false}
    />,
  );

  const thumb = screen.getByRole("slider");
  thumb.focus();
  await user.keyboard("{ArrowRight}");
  expect(audio.currentTime).toBeCloseTo(0.001, 4);

  audio.currentTime = 7;
  fireEvent.timeUpdate(audio);
  expect(thumb).toHaveAttribute("aria-valuenow", "7");
  expect(thumb).toHaveFocus();
  expect(thumb).toHaveAccessibleName("Time");
});
