import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Controller, FormProvider, useForm } from "react-hook-form";
import { DateTimeInput } from "./datetime-input";
import { DateTimePicker } from "./datetime-picker";

afterEach(cleanup);
afterEach(() => vi.unstubAllGlobals());

function EntryDateField({
  creationDate,
  loading,
  onChange,
}: {
  creationDate: Date;
  loading: boolean;
  onChange: (date: Date | undefined) => void;
}) {
  const form = useForm({
    values: { creationDate },
    resetOptions: { keepDirtyValues: true },
  });
  return (
    <FormProvider {...form}>
      {loading ? null : (
        <Controller
          control={form.control}
          name="creationDate"
          render={({ field }) => (
            <DateTimePicker
              value={field.value}
              onChange={(date) => {
                onChange(date);
                field.onChange(date);
              }}
              renderTrigger={({ open, value, setOpen }) => (
                <DateTimeInput
                  value={value}
                  onChange={(date) => {
                    if (!open) {
                      onChange(date);
                      field.onChange(date);
                    }
                  }}
                  disabled={open}
                  onCalendarClick={() => setOpen(!open)}
                />
              )}
            />
          )}
        />
      )}
    </FormProvider>
  );
}

describe("DateTimeInput", () => {
  it("does not publish the initial value as a user edit", () => {
    const onChange = vi.fn();
    render(
      <DateTimeInput
        value={new Date("2020-04-05T06:07:08.123Z")}
        timezone="UTC"
        onChange={onChange}
      />,
    );

    expect(screen.getByRole("textbox")).toHaveValue("2020-04-05 06:07:08");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("accepts loaded or reset values without writing stale segments back", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <DateTimeInput
        value={new Date("2026-11-05T15:00:00Z")}
        timezone="UTC"
        onChange={onChange}
      />,
    );

    rerender(
      <DateTimeInput
        value={new Date("2020-04-05T06:07:08.123Z")}
        timezone="UTC"
        onChange={onChange}
      />,
    );

    expect(screen.getByRole("textbox")).toHaveValue("2020-04-05 06:07:08");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("publishes a valid keyboard edit", () => {
    const onChange = vi.fn();
    render(
      <DateTimeInput
        value={new Date("2020-04-05T06:07:08Z")}
        timezone="UTC"
        onChange={onChange}
      />,
    );
    const input = screen.getByRole("textbox");
    fireEvent.click(input, { target: { selectionStart: 17 } });
    fireEvent.keyDown(input, { key: "9" });

    expect(input).toHaveValue("2020-04-05 06:07:09");
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      new Date("2020-04-05T06:07:09Z"),
    );
  });

  it("keeps incomplete edits local until the date is valid", () => {
    const onChange = vi.fn();
    render(
      <DateTimeInput
        value={new Date("2020-04-05T06:07:08Z")}
        timezone="UTC"
        onChange={onChange}
      />,
    );
    const input = screen.getByRole("textbox");
    fireEvent.click(input, { target: { selectionStart: 0 } });
    fireEvent.keyDown(input, { key: "Backspace" });
    fireEvent.keyDown(input, { key: "2" });

    expect(onChange).not.toHaveBeenCalled();

    for (const key of ["0", "2", "1"]) {
      fireEvent.keyDown(input, { key });
    }
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      new Date("2021-04-05T06:07:08Z"),
    );
  });

  it("does not overwrite a loaded entry date with the temporary current time", () => {
    const onChange = vi.fn();
    const currentDate = new Date("2026-11-05T15:00:00.456");
    const originalDate = new Date("2020-04-05T06:07:08.123");
    const { rerender } = render(
      <EntryDateField creationDate={currentDate} loading onChange={onChange} />,
    );

    rerender(
      <EntryDateField
        creationDate={originalDate}
        loading={false}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("textbox")).toHaveValue("2020-04-05 06:07:08");
    expect(onChange).not.toHaveBeenCalled();

    rerender(
      <EntryDateField
        creationDate={new Date(originalDate)}
        loading={false}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("textbox")).toHaveValue("2020-04-05 06:07:08");
    expect(onChange).not.toHaveBeenCalled();

    const input = screen.getByRole("textbox");
    fireEvent.click(input, { target: { selectionStart: 17 } });
    fireEvent.keyDown(input, { key: "9" });
    expect(input).toHaveValue("2020-04-05 06:07:09");
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      new Date("2020-04-05T06:07:09"),
    );
  });

  it("updates the display format without changing the timestamp", () => {
    const onChange = vi.fn();
    const value = new Date("2020-04-05T06:07:08Z");
    const { rerender } = render(
      <DateTimeInput value={value} timezone="UTC" onChange={onChange} />,
    );

    rerender(
      <DateTimeInput
        value={value}
        timezone="UTC"
        format="yyyy-MM-dd"
        onChange={onChange}
      />,
    );

    expect(screen.getByRole("textbox")).toHaveValue("2020-04-05");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("publishes a meridiem edit in a 12-hour format", () => {
    const onChange = vi.fn();
    render(
      <DateTimeInput
        value={new Date("2020-04-05T06:07:08Z")}
        timezone="UTC"
        format="yyyy-MM-dd hh:mm:ss a"
        onChange={onChange}
      />,
    );
    const input = screen.getByRole("textbox");
    fireEvent.click(input, { target: { selectionStart: 20 } });
    fireEvent.keyDown(input, { key: "p" });

    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      new Date("2020-04-05T18:07:08Z"),
    );
  });

  it("edits the displayed day in a zone with a fractional offset", () => {
    const onChange = vi.fn();
    render(
      <DateTimeInput
        value={new Date("2026-02-28T20:30:24Z")}
        timezone="Asia/Kathmandu"
        onChange={onChange}
      />,
    );
    const input = screen.getByRole("textbox");
    expect(input).toHaveValue("2026-03-01 02:15:24");
    fireEvent.click(input, { target: { selectionStart: 17 } });
    fireEvent.keyDown(input, { key: "9" });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      new Date("2026-02-28T20:30:09Z"),
    );
  });

  it("keeps a nonexistent spring-forward time local instead of publishing a different hour", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const onChange = vi.fn();
    const onSubmit = vi.fn();
    render(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <DateTimeInput
          value={new Date("2026-03-08T06:30:00Z")}
          timezone="America/New_York"
          onChange={onChange}
        />
        <button type="submit">Update</button>
      </form>,
    );
    const input = screen.getByRole("textbox");
    fireEvent.click(input, { target: { selectionStart: 11 } });
    fireEvent.keyDown(input, { key: "Backspace" });
    fireEvent.keyDown(input, { key: "2" });
    expect(input).toHaveValue("2026-03-08 02:30:00");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(input).toHaveFocus();
    expect(screen.getByRole("tooltip")).toHaveTextContent(/skipped times/);

    fireEvent.keyDown(input, { key: "Backspace" });
    fireEvent.keyDown(input, { key: "3" });
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      new Date("2026-03-08T07:30:00Z"),
    );
  });

  it("chooses the earlier occurrence when typing a new ambiguous time", () => {
    const onChange = vi.fn();
    render(<DateTimeInput timezone="America/New_York" onChange={onChange} />);
    const input = screen.getByRole("textbox");
    fireEvent.click(input, { target: { selectionStart: 0 } });
    for (const key of "2026110101309") fireEvent.keyDown(input, { key });
    expect(input).toHaveValue("2026-11-01 01:30:09");
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      new Date("2026-11-01T05:30:09Z"),
    );
  });

  it.each([
    ["America/New_York", "2026-11-01T05:30", "2026-11-01 01:30"],
    ["America/New_York", "2026-11-01T06:30", "2026-11-01 01:30"],
    ["Australia/Lord_Howe", "2026-04-04T14:47", "2026-04-05 01:47"],
    ["Australia/Lord_Howe", "2026-04-04T15:17", "2026-04-05 01:47"],
  ])(
    "keeps the original occurrence of a repeated time in %s at %sZ",
    (timezone, utc, local) => {
      const onChange = vi.fn();
      render(
        <DateTimeInput
          value={new Date(`${utc}:24Z`)}
          timezone={timezone}
          onChange={onChange}
        />,
      );
      const input = screen.getByRole("textbox");
      expect(input).toHaveValue(`${local}:24`);
      fireEvent.click(input, { target: { selectionStart: 17 } });
      fireEvent.keyDown(input, { key: "9" });
      expect(onChange).toHaveBeenCalledExactlyOnceWith(new Date(`${utc}:09Z`));
    },
  );
});

describe("DateTimePicker", () => {
  it("opens the calendar on the selected day and returns focus on Escape", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <EntryDateField
        creationDate={new Date(2024, 0, 31, 14, 25, 36, 451)}
        loading={false}
        onChange={onChange}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Choose date" });
    trigger.focus();
    await user.keyboard("{Enter}");
    expect(
      screen.getByRole("button", { name: /January 31st, 2024/ }),
    ).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(
      screen.getByRole("button", { name: /February 1st, 2024/ }),
    ).toHaveFocus();
    await user.keyboard("{Enter}{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.getByRole("textbox")).toHaveValue("2024-01-31 14:25:36");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("supports keyboard paging and selection on the default trigger without submitting its form", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onSubmit = vi.fn();
    render(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <DateTimePicker
          value={new Date("2024-01-30T20:30:24.123Z")}
          timezone="Asia/Kathmandu"
          onChange={onChange}
        />
      </form>,
    );
    await user.tab();
    await user.keyboard("{Enter}{PageDown}{Enter}");
    expect(screen.getByText("Feb 29, 2024 02:15:24")).toBeVisible();
    expect(onChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      new Date("2024-02-28T20:30:24.123Z"),
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("preserves the exact instant when confirming a repeated hour", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const value = new Date("2026-11-01T06:30:24.456Z");
    render(
      <DateTimePicker
        value={value}
        timezone="America/New_York"
        onChange={onChange}
      />,
    );
    await user.click(screen.getByText("Nov 1, 2026 01:30:24"));
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(value);
  });

  it("uses the selected hour's offset when the 12-hour clock crosses a DST change", () => {
    const onChange = vi.fn();
    render(
      <DateTimePicker
        value={new Date("2026-03-08T06:20:10Z")}
        timezone="America/New_York"
        use12HourFormat
        timePicker={{ hour: true }}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByText("Mar 8, 2026 01:20:10 AM"));
    fireEvent.click(screen.getByRole("combobox"));
    expect(screen.getByRole("button", { name: "02" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "04" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      new Date("2026-03-08T08:20:10Z"),
    );
  });

  it("blocks a day change into a skipped hour until a valid time is chosen", () => {
    const onChange = vi.fn();
    render(
      <DateTimePicker
        value={new Date("2026-03-07T07:30:00.456Z")}
        timezone="America/New_York"
        use12HourFormat
        timePicker={{ hour: true }}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByText("Mar 7, 2026 02:30:00 AM"));
    const day = screen.getByRole("button", { name: /March 8th, 2026/ });
    fireEvent.click(day);
    expect(screen.getByRole("alert")).toHaveTextContent(/does not exist/);
    expect(screen.getByRole("button", { name: "Done" })).toBeDisabled();
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getByRole("button", { name: "PM" }));
    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(day);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("combobox"));
    expect(screen.getByRole("button", { name: "AM" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      new Date("2026-03-08T18:30:00.456Z"),
    );
  });

  it("allows only the existing minutes of a half-hour spring transition", () => {
    const onChange = vi.fn();
    render(
      <DateTimePicker
        value={new Date("2026-10-03T15:36:12.789Z")}
        timezone="Australia/Lord_Howe"
        timePicker={{ minute: true }}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByText("Oct 4, 2026 02:36:12"));
    fireEvent.click(screen.getByRole("combobox"));
    expect(screen.getByRole("button", { name: "29" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "30" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      new Date("2026-10-03T15:30:12.789Z"),
    );
  });

  it("browses from a 31st to leap day without changing the clock or milliseconds", () => {
    const onChange = vi.fn();
    render(
      <DateTimePicker
        value={new Date("2024-01-30T20:30:24.123Z")}
        timezone="Asia/Kathmandu"
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByText("Jan 31, 2024 02:15:24"));
    fireEvent.click(screen.getByText("January"));
    expect(screen.getByRole("button", { name: "Jan" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Feb" }));
    expect(
      screen.getByRole("button", { name: "Choose year and month" }),
    ).toHaveFocus();
    fireEvent.click(
      screen.getByRole("button", { name: /February 29th, 2024/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      new Date("2024-02-28T20:30:24.123Z"),
    );
  });

  it("limits the visible month and clamps partial hours to exact instants in the display zone", () => {
    const onChange = vi.fn();
    const max = new Date("2026-02-28T21:30:28.987Z");
    render(
      <DateTimePicker
        value={new Date("2026-02-28T20:45:24.456Z")}
        min={new Date("2026-02-28T19:00:12.301Z")}
        max={max}
        timezone="Asia/Kathmandu"
        timePicker={{ hour: true }}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByText("Mar 1, 2026 02:30:24"));
    expect(
      screen.getByRole("button", { name: "Previous month" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next month" })).toBeDisabled();
    fireEvent.click(screen.getByRole("combobox"));
    expect(screen.getByRole("button", { name: "04" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "00" }));
    expect(screen.getByText("Mar 1, 2026 00:45:12")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "03" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(max);
  });

  it("bounds an empty draft at epoch zero and only clears on request", () => {
    const onChange = vi.fn();
    const picker = (value?: Date) => (
      <DateTimePicker
        value={value}
        max={new Date(0)}
        timezone="UTC"
        clearable
        onChange={onChange}
      />
    );
    const { rerender } = render(picker());
    fireEvent.click(screen.getByText("Pick a date"));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(new Date(0));
    rerender(picker(new Date(0)));
    fireEvent.click(screen.getByRole("button", { name: "Clear date" }));
    expect(onChange).toHaveBeenNthCalledWith(2, undefined);
  });

  it("carries the latest wall time across a day change and DST boundary", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const picker = (value: Date) => (
      <DateTimePicker
        value={value}
        timezone="America/New_York"
        onChange={onChange}
      />
    );
    const { rerender } = render(picker(new Date("2026-03-02T12:00:00Z")));
    rerender(picker(new Date("2026-03-07T19:25:36.451Z")));
    await user.click(screen.getByText("Mar 7, 2026 14:25:36"));
    await user.click(screen.getByRole("button", { name: /March 9th, 2026/ }));
    expect(onChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      new Date("2026-03-09T18:25:36.451Z"),
    );
  });

  it("does not emit calendar previews or cancellation, but still submits Done", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onSubmit = vi.fn();
    const creationDate = new Date("2020-04-05T06:07:08.123");
    render(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <EntryDateField
          creationDate={creationDate}
          loading={false}
          onChange={onChange}
        />
      </form>,
    );

    await user.click(screen.getByRole("button"));
    expect(screen.getByRole("textbox")).toBeDisabled();
    expect(onChange).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("textbox")).toHaveValue("2020-04-05 06:07:08");
    expect(onChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button"));
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(creationDate);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue("2020-04-05 06:07:08");
  });
});
