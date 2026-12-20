/**
 * Shadcn Datetime Picker with support for timezone, date and time selection, minimum and maximum date limits, and 12-hour format...
 * Check out the live demo at https://shadcn-datetime-picker-pro.vercel.app/
 * Find the latest source code at https://github.com/huybuidac/shadcn-datetime-picker
 */
"use client";

import * as React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  Clock,
  XCircle,
  Calendar,
} from "lucide-react";
import { DayPicker, type DayPickerProps, TZDate } from "@daypicker/react";

import { cn } from "@lyricova/components/utils";
import {
  clampTime,
  editZonedTime,
  temporal,
  timeSlot,
  zonedTime,
} from "@lyricova/components/utils/dateTime";
import {
  Button,
  buttonVariants,
} from "@lyricova/components/components/ui/button";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@lyricova/components/components/ui/popover";
import { ScrollArea } from "@lyricova/components/components/ui/scroll-area";

export type CalendarProps = Omit<DayPickerProps, "mode">;

const AM_VALUE = 0;
const PM_VALUE = 1;

function pickerDate(value: Temporal.ZonedDateTime) {
  return new TZDate(value.epochMilliseconds, value.timeZoneId);
}

function firstOfMonth(month: Temporal.PlainYearMonth, timeZone: string) {
  return pickerDate(month.toPlainDate({ day: 1 }).toZonedDateTime(timeZone));
}

export type DateTimePickerProps = {
  /**
   * The modality of the popover. When set to true, interaction with outside elements will be disabled and only popover content will be visible to screen readers.
   * If you want to use the datetime picker inside a dialog, you should set this to true.
   * @default false
   */
  modal?: boolean;
  /**
   * The datetime value to display and control.
   */
  value: Date | undefined;
  /**
   * Callback function to handle datetime changes.
   */
  onChange: (date: Date | undefined) => void;
  /**
   * The minimum datetime value allowed.
   * @default undefined
   */
  min?: Date;
  /**
   * The maximum datetime value allowed.
   */
  max?: Date;
  /**
   * The time zone for displaying and editing the timestamp. Defaults to local time.
   * For a complete list of valid time zone identifiers, refer to:
   * https://en.wikipedia.org/wiki/List_of_tz_database_time_zones
   * @default undefined
   */
  timezone?: string;
  /**
   * Whether the datetime picker is disabled.
   * @default false
   */
  disabled?: boolean;
  /**
   * Whether to show the time picker.
   * @default false
   */
  hideTime?: boolean;
  /**
   * Whether to use 12-hour format.
   * @default false
   */
  use12HourFormat?: boolean;
  /**
   * Whether to show the clear button.
   * @default false
   */
  clearable?: boolean;
  /**
   * Custom class names for the component.
   */
  classNames?: {
    /**
     * Custom class names for the trigger (the button that opens the picker).
     */
    trigger?: string;
  };
  timePicker?: {
    hour?: boolean;
    minute?: boolean;
    second?: boolean;
  };
  /**
   * Custom render function for the trigger.
   */
  renderTrigger?: (props: DateTimeRenderTriggerProps) => React.ReactNode;
};

export type DateTimeRenderTriggerProps = {
  value: Date | undefined;
  open: boolean;
  timezone?: string;
  disabled?: boolean;
  use12HourFormat?: boolean;
  setOpen: (open: boolean) => void;
};

export function DateTimePicker({
  value,
  onChange,
  renderTrigger,
  min,
  max,
  timezone,
  hideTime,
  use12HourFormat,
  disabled,
  clearable,
  classNames,
  timePicker,
  modal = false,
  ...props
}: DateTimePickerProps & CalendarProps) {
  const [open, setOpen] = useState(false);
  const [monthYearPicker, setMonthYearPicker] = useState<
    "month" | "year" | false
  >(false);
  const monthYearToggle = useRef<HTMLButtonElement>(null);
  const initial = useMemo(
    () => zonedTime(value ?? new Date(), timezone),
    [value, timezone],
  );
  const minDate = useMemo(
    () => (min ? zonedTime(min, timezone) : undefined),
    [min, timezone],
  );
  const maxDate = useMemo(
    () => (max ? zonedTime(max, timezone) : undefined),
    [max, timezone],
  );
  const minMonth = minDate?.toPlainDate().toPlainYearMonth();
  const maxMonth = maxDate?.toPlainDate().toPlainYearMonth();
  const firstDay = minDate && pickerDate(minDate);
  const lastDay = maxDate && pickerDate(maxDate);
  const openingTime = clampTime(initial, minDate, maxDate);
  const [draft, setDraft] = useState(openingTime);
  const [invalidDay, setInvalidDay] = useState(false);
  const [month, setMonth] = useState(() =>
    openingTime.toPlainDate().toPlainYearMonth(),
  );
  const monthDate = useMemo(
    () => firstOfMonth(month, initial.timeZoneId),
    [month, initial.timeZoneId],
  );

  function updateDraft(next: Temporal.ZonedDateTime) {
    setInvalidDay(false);
    setDraft(clampTime(next, minDate, maxDate));
  }

  function onDayChanged(selected: Date) {
    const { year, month, day } = zonedTime(selected, draft.timeZoneId);
    const next = editZonedTime(draft, { year, month, day });
    if (!next) {
      setInvalidDay(true);
      return;
    }
    updateDraft(next);
  }

  const onSubmit = useCallback(() => {
    onChange(new Date(draft.epochMilliseconds));
    setOpen(false);
  }, [draft, onChange]);

  const onMonthYearChanged = useCallback(
    (d: Temporal.PlainYearMonth, mode: "month" | "year") => {
      setMonth(d);
      if (mode === "year") {
        setMonthYearPicker("month");
      } else {
        setMonthYearPicker(false);
        monthYearToggle.current?.focus();
      }
    },
    [setMonth, setMonthYearPicker],
  );
  const onNextMonth = useCallback(() => {
    setMonth((month) => month.add({ months: 1 }));
  }, []);
  const onPrevMonth = useCallback(() => {
    setMonth((month) => month.subtract({ months: 1 }));
  }, []);

  useEffect(() => {
    if (open) {
      setDraft(openingTime);
      setInvalidDay(false);
      setMonth(openingTime.toPlainDate().toPlainYearMonth());
      setMonthYearPicker(false);
    }
  }, [open, openingTime]);

  const displayValue = useMemo(
    () => (open ? pickerDate(draft) : value && pickerDate(initial)),
    [open, draft, value, initial],
  );

  const dislayFormat = useMemo(() => {
    if (!displayValue) return "Pick a date";
    return format(
      displayValue,
      `${!hideTime ? "MMM" : "MMMM"} d, yyyy${
        !hideTime ? (use12HourFormat ? " hh:mm:ss a" : " HH:mm:ss") : ""
      }`,
    );
  }, [displayValue, hideTime, use12HourFormat]);

  return (
    <Popover open={open} onOpenChange={setOpen} modal={modal}>
      {renderTrigger ? (
        <PopoverAnchor>
          <PopoverTrigger asChild>
            {renderTrigger({
              value: displayValue,
              open,
              timezone,
              disabled,
              use12HourFormat,
              setOpen,
            })}
          </PopoverTrigger>
        </PopoverAnchor>
      ) : (
        <PopoverAnchor
          className={cn(
            "flex h-9 w-full items-center rounded-md border border-input text-sm font-normal shadow-sm",
            !displayValue && "text-muted-foreground",
            disabled && "opacity-50",
            classNames?.trigger,
          )}
        >
          <PopoverTrigger
            disabled={disabled}
            className="flex h-full grow cursor-pointer items-center rounded-md px-3 disabled:cursor-not-allowed"
          >
            <Calendar className="mr-2 size-4" />
            {dislayFormat}
          </PopoverTrigger>
          {clearable && value && (
            <Button
              type="button"
              disabled={disabled}
              variant="ghost"
              size="sm"
              aria-label="Clear date"
              className="me-1 size-6 p-1"
              onClick={() => {
                onChange(undefined);
                setOpen(false);
              }}
            >
              <XCircle className="size-4" />
            </Button>
          )}
        </PopoverAnchor>
      )}
      {/* Unmount on close so a quick reopen cannot focus a cancelled day. */}
      <PopoverContent className="flex w-auto flex-col gap-2 p-2 data-[state=closed]:hidden">
        <div className="flex items-center justify-between">
          <div className="text-md font-bold ms-2 flex items-center cursor-pointer">
            <div>
              <span
                onClick={() =>
                  setMonthYearPicker(
                    monthYearPicker === "month" ? false : "month",
                  )
                }
              >
                {format(monthDate, "MMMM")}
              </span>
              <span
                className="ms-1"
                onClick={() =>
                  setMonthYearPicker(
                    monthYearPicker === "year" ? false : "year",
                  )
                }
              >
                {format(monthDate, "yyyy")}
              </span>
            </div>
            <Button
              ref={monthYearToggle}
              variant="ghost"
              size="icon"
              aria-label="Choose year and month"
              aria-expanded={!!monthYearPicker}
              onClick={() =>
                setMonthYearPicker(monthYearPicker ? false : "year")
              }
            >
              {monthYearPicker ? <ChevronUpIcon /> : <ChevronDownIcon />}
            </Button>
          </div>
          <div
            className={cn("flex space-x-2", monthYearPicker ? "hidden" : "")}
          >
            <Button
              variant="ghost"
              size="icon"
              aria-label="Previous month"
              disabled={minMonth?.equals(month)}
              onClick={onPrevMonth}
            >
              <ChevronLeftIcon />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Next month"
              disabled={maxMonth?.equals(month)}
              onClick={onNextMonth}
            >
              <ChevronRightIcon />
            </Button>
          </div>
        </div>
        <div className="relative overflow-hidden flex flex-col gap-2">
          <DayPicker
            timeZone={timezone}
            autoFocus
            hideNavigation
            showOutsideDays
            month={monthDate}
            startMonth={firstDay}
            endMonth={lastDay}
            disabled={[
              ...(lastDay ? [{ after: lastDay }] : []),
              ...(firstDay ? [{ before: firstDay }] : []),
            ]}
            onMonthChange={(d) =>
              setMonth(
                zonedTime(d, draft.timeZoneId).toPlainDate().toPlainYearMonth(),
              )
            }
            {...props}
            mode="single"
            required
            selected={displayValue}
            onSelect={onDayChanged}
            classNames={{
              root: monthYearPicker ? "invisible" : "",
              dropdowns: "flex w-full gap-2",
              months: "flex w-full h-fit",
              month: "flex flex-col w-full",
              month_caption: "sr-only",
              month_grid: "w-full border-collapse",
              weekdays: "flex justify-between mt-2",
              weekday:
                "text-muted-foreground rounded-md w-9 font-normal text-[0.8rem]",
              week: "flex w-full justify-between mt-2",
              day: "relative flex size-9 items-center justify-center p-0 text-center text-sm focus-within:z-20",
              day_button: cn(
                buttonVariants({ variant: "ghost" }),
                "size-9 rounded-md p-0 font-normal",
              ),
              selected:
                "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground focus:bg-primary focus:text-primary-foreground rounded-l-md rounded-r-md",
              today: "bg-accent text-accent-foreground",
              outside:
                "text-muted-foreground opacity-50 aria-selected:bg-accent/50 aria-selected:text-muted-foreground aria-selected:opacity-30",
              disabled: "text-muted-foreground opacity-50",
              hidden: "invisible",
            }}
          />
          {monthYearPicker && (
            <MonthYearPicker
              value={month}
              mode={monthYearPicker}
              onChange={onMonthYearChanged}
              minDate={minMonth}
              maxDate={maxMonth}
            />
          )}
        </div>
        <div className="flex flex-col gap-2">
          {!hideTime && (
            <TimePicker
              timePicker={timePicker}
              value={draft}
              onChange={updateDraft}
              use12HourFormat={use12HourFormat}
              min={minDate}
              max={maxDate}
            />
          )}
          {invalidDay && (
            <p
              role="alert"
              className="max-w-64 text-sm text-destructive-foreground"
            >
              This time does not exist on that date.{" "}
              {hideTime
                ? "Choose a different date."
                : "Choose another time, then select the date again."}
            </p>
          )}
          <div className="flex flex-row-reverse items-center justify-between">
            <Button
              className="ms-2 h-7 px-2"
              onClick={onSubmit}
              disabled={invalidDay}
            >
              Done
            </Button>
            {timezone && (
              <div className="text-sm">
                <span>Timezone:</span>
                <span className="font-semibold ms-1">{timezone}</span>
              </div>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function MonthYearPicker({
  value,
  minDate,
  maxDate,
  mode,
  onChange,
}: {
  value: Temporal.PlainYearMonth;
  mode: "month" | "year";
  minDate?: Temporal.PlainYearMonth;
  maxDate?: Temporal.PlainYearMonth;
  onChange: (value: Temporal.PlainYearMonth, mode: "month" | "year") => void;
}) {
  const yearRef = useRef<HTMLDivElement>(null);
  const years = useMemo(() => {
    const years: TimeOption[] = [];
    for (let i = 1912; i < 2100; i++) {
      const disabled =
        (!!minDate && i < minDate.year) || (!!maxDate && i > maxDate.year);
      years.push({ value: i, label: i.toString(), disabled });
    }
    return years;
  }, [minDate, maxDate]);
  const months = useMemo(() => {
    const months: TimeOption[] = [];
    for (let i = 1; i <= 12; i++) {
      const month = value.with({ month: i });
      const disabled =
        (!!minDate && temporal.PlainYearMonth.compare(month, minDate) < 0) ||
        (!!maxDate && temporal.PlainYearMonth.compare(month, maxDate) > 0);
      months.push({
        value: i,
        label: format(new Date(2000, i - 1), "MMM"),
        disabled,
      });
    }
    return months;
  }, [value, minDate, maxDate]);

  const onYearChange = useCallback(
    (v: TimeOption) => {
      let newDate = value.with({ year: v.value });
      if (minDate && temporal.PlainYearMonth.compare(newDate, minDate) < 0)
        newDate = minDate;
      if (maxDate && temporal.PlainYearMonth.compare(newDate, maxDate) > 0)
        newDate = maxDate;
      onChange(newDate, "year");
    },
    [onChange, value, minDate, maxDate],
  );

  useEffect(() => {
    if (mode === "year") {
      yearRef.current?.scrollIntoView({ behavior: "auto", block: "center" });
    }
  }, [mode, value]);
  return (
    <div className="absolute inset-0">
      <ScrollArea className="h-full">
        {mode === "year" && (
          <div className="grid grid-cols-4">
            {years.map((year) => (
              <div
                key={year.value}
                ref={year.value === value.year ? yearRef : undefined}
              >
                <Button
                  disabled={year.disabled}
                  autoFocus={value.year === year.value}
                  variant={value.year === year.value ? "default" : "ghost"}
                  className="rounded-full"
                  onClick={() => onYearChange(year)}
                >
                  {year.label}
                </Button>
              </div>
            ))}
          </div>
        )}
        {mode === "month" && (
          <div className="grid grid-cols-3 gap-4">
            {months.map((month) => (
              <Button
                key={month.value}
                size="lg"
                disabled={month.disabled}
                variant={value.month === month.value ? "default" : "ghost"}
                className="rounded-full"
                autoFocus={value.month === month.value}
                onClick={() =>
                  onChange(value.with({ month: month.value }), "month")
                }
              >
                {month.label}
              </Button>
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

interface TimeOption {
  value: number;
  label: string;
  disabled: boolean;
}

interface ClockOption {
  value: number;
  label: string;
  date: Temporal.ZonedDateTime | undefined;
}

function TimePicker({
  value,
  onChange,
  use12HourFormat,
  min,
  max,
  timePicker,
}: {
  use12HourFormat?: boolean;
  value: Temporal.ZonedDateTime;
  onChange: (date: Temporal.ZonedDateTime) => void;
  min?: Temporal.ZonedDateTime;
  max?: Temporal.ZonedDateTime;
  timePicker?: DateTimePickerProps["timePicker"];
}) {
  const { hour, minute, second } = value;
  const ampm = hour < 12 ? AM_VALUE : PM_VALUE;

  const [open, setOpen] = useState(false);
  const options = useMemo(() => {
    if (!open) return;
    const option = (
      unit: "hour" | "minute" | "second" | "period",
      amount: number,
      label = String(amount).padStart(2, "0"),
    ): ClockOption => ({
      value: amount,
      label,
      date: timeSlot(value, unit, amount, min, max),
    });
    return {
      hours: Array.from({ length: use12HourFormat ? 12 : 24 }, (_, i) =>
        use12HourFormat
          ? option("hour", i + ampm * 12, String(i || 12).padStart(2, "0"))
          : option("hour", i),
      ),
      minutes: Array.from({ length: 60 }, (_, i) => option("minute", i)),
      seconds: Array.from({ length: 60 }, (_, i) => option("second", i)),
      ampmOptions: [
        option("period", AM_VALUE, "AM"),
        option("period", PM_VALUE, "PM"),
      ],
    };
  }, [open, value, min, max, use12HourFormat, ampm]);

  const hourRef = useRef<HTMLDivElement>(null);
  const minuteRef = useRef<HTMLDivElement>(null);
  const secondRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      if (open) {
        hourRef.current?.scrollIntoView({ behavior: "auto" });
        minuteRef.current?.scrollIntoView({ behavior: "auto" });
        secondRef.current?.scrollIntoView({ behavior: "auto" });
      }
    }, 1);
    return () => clearTimeout(timeoutId);
  }, [open]);

  const display = useMemo(() => {
    const arr = [];
    for (const element of ["hour", "minute", "second"]) {
      if (!timePicker || timePicker[element as keyof typeof timePicker]) {
        if (element === "hour") {
          arr.push(use12HourFormat ? "hh" : "HH");
        } else {
          arr.push(element === "minute" ? "mm" : "ss");
        }
      }
    }
    return format(
      pickerDate(value),
      arr.join(":") + (use12HourFormat ? " a" : ""),
    );
  }, [value, use12HourFormat, timePicker]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="justify-between"
        >
          <Clock className="mr-2 size-4" />
          {display}
          <ChevronDownIcon className="ml-2 size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="p-0" side="top">
        <div className="flex-col gap-2 p-2">
          <div className="flex h-56 grow">
            {(!timePicker || timePicker.hour) && (
              <ScrollArea className="h-full flex-grow">
                <div className="flex grow flex-col items-stretch overflow-y-auto pe-2 pb-48">
                  {options?.hours.map((v) => (
                    <div
                      key={v.value}
                      ref={v.value === hour ? hourRef : undefined}
                    >
                      <TimeItem
                        option={v}
                        selected={v.value === hour}
                        onSelect={onChange}
                        className="h-8"
                      />
                    </div>
                  ))}
                </div>
              </ScrollArea>
            )}
            {(!timePicker || timePicker.minute) && (
              <ScrollArea className="h-full flex-grow">
                <div className="flex grow flex-col items-stretch overflow-y-auto pe-2 pb-48">
                  {options?.minutes.map((v) => (
                    <div
                      key={v.value}
                      ref={v.value === minute ? minuteRef : undefined}
                    >
                      <TimeItem
                        option={v}
                        selected={v.value === minute}
                        onSelect={onChange}
                        className="h-8"
                      />
                    </div>
                  ))}
                </div>
              </ScrollArea>
            )}
            {(!timePicker || timePicker.second) && (
              <ScrollArea className="h-full flex-grow">
                <div className="flex grow flex-col items-stretch overflow-y-auto pe-2 pb-48">
                  {options?.seconds.map((v) => (
                    <div
                      key={v.value}
                      ref={v.value === second ? secondRef : undefined}
                    >
                      <TimeItem
                        option={v}
                        selected={v.value === second}
                        onSelect={onChange}
                        className="h-8"
                      />
                    </div>
                  ))}
                </div>
              </ScrollArea>
            )}
            {use12HourFormat && (
              <ScrollArea className="h-full flex-grow">
                <div className="flex grow flex-col items-stretch overflow-y-auto pe-2">
                  {options?.ampmOptions.map((v) => (
                    <TimeItem
                      key={v.value}
                      option={v}
                      selected={v.value === ampm}
                      onSelect={onChange}
                      className="h-8"
                    />
                  ))}
                </div>
              </ScrollArea>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

const TimeItem = ({
  option,
  selected,
  onSelect,
  className,
}: {
  option: ClockOption;
  selected: boolean;
  onSelect: (date: Temporal.ZonedDateTime) => void;
  className?: string;
}) => {
  return (
    <Button
      variant="ghost"
      className={cn("flex justify-center px-1 pe-2 ps-1", className)}
      onClick={() => option.date && onSelect(option.date)}
      disabled={!option.date}
    >
      <div className="w-4">
        {selected && <CheckIcon className="my-auto size-4" />}
      </div>
      <span className="ms-2">{option.label}</span>
    </Button>
  );
};
