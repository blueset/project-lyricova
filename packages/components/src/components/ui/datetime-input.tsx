import * as React from "react";

import { cn } from "@lyricova/components/utils";
import { inputTime } from "@lyricova/components/utils/dateTime";
import { format, parse, isValid, transpose } from "date-fns";
import {
  useRef,
  useState,
  useMemo,
  useEffect,
  useLayoutEffect,
  useCallback,
} from "react";
import { CalendarIcon, CircleAlert, CircleCheck } from "lucide-react";
import { Button } from "@lyricova/components/components/ui/button";
import { useFormContext } from "react-hook-form";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@lyricova/components/components/ui/tooltip";
import { TZDate } from "@daypicker/react";

type DateTimeInputProps = Pick<
  React.ComponentProps<"button">,
  "aria-controls" | "aria-expanded" | "aria-haspopup" | "onClick"
> & {
  className?: string;
  value?: Date;
  /** Called for valid user edits, not when synchronizing the controlled value. */
  onChange?: (date?: Date) => void;
  format?: string;
  disabled?: boolean;
  clearable?: boolean;
  timezone?: string;
  hideCalendarIcon?: boolean;
  hideValidationIcon?: boolean;
  onCalendarClick?: () => void;
  endAdornment?: React.ReactNode;
};

// https://date-fns.org/v4.1.0/docs/format
type SegmentType =
  "year" | "month" | "date" | "hour" | "minute" | "second" | "period" | "space";

const segmentConfigs = [
  {
    type: "year" as SegmentType,
    symbols: ["y"],
  },
  {
    type: "month" as SegmentType,
    symbols: ["M"],
  },
  {
    type: "date" as SegmentType,
    symbols: ["d"],
  },
  {
    type: "hour" as SegmentType,
    symbols: ["h", "H"],
  },
  {
    type: "minute" as SegmentType,
    symbols: ["m"],
  },
  {
    type: "second" as SegmentType,
    symbols: ["s"],
  },
  {
    type: "period" as SegmentType,
    symbols: ["a"],
  },
  {
    type: "space" as SegmentType,
    symbols: [" ", "/", "-", ":", ",", "."],
  },
];

const invalidDateMessage =
  "Enter a valid local date and time from 1901 to 2099. Check for skipped times when clocks change.";

const mergeRefs = <T,>(...refs: Array<React.MutableRefObject<T | null>>) => {
  return (node: T | null) => {
    for (const ref of refs) {
      if (ref) ref.current = node;
    }
  };
};
const DateTimeInput = React.forwardRef<HTMLButtonElement, DateTimeInputProps>(
  (options: DateTimeInputProps, ref) => {
    const {
      format: formatProp,
      value: _value,
      timezone,
      endAdornment,
    } = options;
    const value = useMemo(
      () => (_value ? new TZDate(_value, timezone) : undefined),
      [_value, timezone],
    );
    const form = useFormContext();
    const formatStr = React.useMemo(
      () => formatProp || "yyyy-MM-dd HH:mm:ss",
      [formatProp],
    );
    const inputRef = useRef<HTMLInputElement>(null);

    const [segments, setSegments] = useState<Segment[]>([]);
    const [selectedSegmentAt, setSelectedSegmentAt] = useState<
      number | undefined
    >(undefined);

    useEffect(() => {
      if (form?.formState.isSubmitted) {
        setSegments(parseFormat(formatStr, value));
      }
    }, [form?.formState.isSubmitted]);
    useEffect(() => {
      // console.error('valueChanged', {formatStr, inputStr, value});
      setSegments(parseFormat(formatStr, value));
    }, [formatStr, value]);

    const curSegment = useMemo(() => {
      if (
        selectedSegmentAt === undefined ||
        selectedSegmentAt < 0 ||
        selectedSegmentAt >= segments.length
      )
        return undefined;
      return segments[selectedSegmentAt];
    }, [segments, selectedSegmentAt]);
    const setCurrentSegment = useCallback(
      (segment: Segment | undefined) => {
        const at = segments?.findIndex((s) => s.index === segment?.index);
        at !== -1 && setSelectedSegmentAt(at);
      },
      [segments, setSelectedSegmentAt],
    );

    const validSegments = useMemo(
      () => segments.filter((s) => s.type !== "space"),
      [segments],
    );
    const inputStr = useMemo(() => formatSegments(segments), [segments]);
    const areAllSegmentsEmpty = useMemo(
      () => validSegments.every((s) => !s.value),
      [validSegments],
    );

    const inputValue = useMemo(
      () => parseSegments(segments, formatStr, value, timezone),
      [segments, formatStr, value, timezone],
    );
    const invalid =
      segments.length > 0 && !inputValue && (!!value || !areAllSegmentsEmpty);
    const errorId = React.useId();
    const [validationOpen, setValidationOpen] = useState(false);
    useEffect(() => {
      // Do not submit the form's last valid timestamp in place of a local edit.
      inputRef.current?.setCustomValidity(invalid ? invalidDateMessage : "");
      if (!invalid) setValidationOpen(false);
    }, [invalid]);

    const onSegmentsChange = useCallback(
      (updatedSegments: Segment[]) => {
        setSegments(updatedSegments);
        const date = parseSegments(updatedSegments, formatStr, value, timezone);
        if (date && value?.getTime() !== date.getTime()) {
          options.onChange?.(date);
        }
      },
      [formatStr, value, timezone, options.onChange],
    );

    const onClick = useEventCallback(
      (event: React.MouseEvent<HTMLInputElement>) => {
        event.preventDefault();
        event.stopPropagation();
        const selectionStart = inputRef.current?.selectionStart;
        if (
          inputRef.current &&
          selectionStart !== undefined &&
          selectionStart !== null
        ) {
          const validSegments = segments.filter((s) => s.type !== "space");
          let segment = validSegments.find(
            (s) =>
              s.index <= selectionStart &&
              s.index + s.symbols.length >= selectionStart,
          );
          !segment &&
            (segment = [...validSegments]
              .reverse()
              .find((s) => s.index <= selectionStart));
          !segment &&
            (segment = validSegments.find((s) => s.index >= selectionStart));
          setCurrentSegment(segment);
          setSelection(inputRef, segment);
        }
      },
      [segments],
    );

    const onSegmentChange = useEventCallback(
      (direction: "left" | "right") => {
        if (!curSegment) return;
        const validSegments = segments.filter((s) => s.type !== "space");
        const segment =
          direction === "left"
            ? [...validSegments]
                .reverse()
                .find((s) => s.index < curSegment.index)
            : validSegments.find((s) => s.index > curSegment.index);
        if (segment) {
          setCurrentSegment(segment);
          setSelection(inputRef, segment);
        }
      },
      [segments, curSegment],
    );

    const onSegmentNumberValueChange = useEventCallback(
      (num: string) => {
        if (!curSegment) return;
        let segment = curSegment;
        let shouldNext = false;
        if (segment.type !== "period") {
          const length = segment.symbols.length;
          const rawValue = parseInt(segment.value).toString();
          let newValue = rawValue.length < length ? rawValue + num : num;
          const parsedDate = parse(
            newValue.padStart(length, "0"),
            segment.symbols,
            parseReference,
          );
          if (!isValid(parsedDate) && newValue.length > 1) {
            newValue = num;
          }
          const updatedSegments = segments.map((s) =>
            s.index === segment.index ? { ...segment, value: newValue } : s,
          );
          onSegmentsChange(updatedSegments);
          segment = updatedSegments.find((s) => s.index === segment.index)!;
          shouldNext = newValue.length === length;
          if (!shouldNext) {
            switch (segment.type) {
              case "month":
                shouldNext = +newValue > 1;
                break;
              case "date":
                shouldNext = +newValue > 3;
                break;
              case "hour":
                shouldNext =
                  +newValue > (segment.symbols.includes("H") ? 2 : 1);
                break;
              case "minute":
              case "second":
                shouldNext = +newValue > 5;
                break;
              default:
                break;
            }
          }
        }
        shouldNext ? onSegmentChange("right") : setSelection(inputRef, segment);
      },
      [segments, curSegment],
    );

    const onSegmentPeriodValueChange = useEventCallback(
      (key: string) => {
        if (curSegment?.type !== "period") return;
        let segment = curSegment;
        let ok = false;
        let newValue = "";
        if (key?.toLowerCase() === "a") {
          newValue = "AM";
          ok = true;
        } else if (key?.toLowerCase() === "p") {
          newValue = "PM";
          ok = true;
        }
        if (ok) {
          const updatedSegments = segments.map((s) =>
            s.index === segment.index ? { ...segment, value: newValue } : s,
          );
          onSegmentsChange(updatedSegments);
          segment = updatedSegments.find((s) => s.index === segment.index)!;
        }
        setSelection(inputRef, segment);
      },
      [segments, curSegment],
    );

    const onSegmentValueRemove = useEventCallback(() => {
      if (!curSegment) return;
      if (curSegment.value) {
        const updatedSegments = segments.map((s) =>
          s.index === curSegment.index ? { ...curSegment, value: "" } : s,
        );
        onSegmentsChange(updatedSegments);
        const segment = updatedSegments.find(
          (s) => s.index === curSegment.index,
        )!;
        setSelection(inputRef, segment);
      } else {
        onSegmentChange("left");
      }
    }, [segments, curSegment]);

    const onKeyDown = useEventCallback(
      (event: React.KeyboardEvent<HTMLInputElement>) => {
        const key = event.key;
        setSelection(inputRef, curSegment);

        switch (key) {
          case "ArrowRight":
          case "ArrowLeft":
            onSegmentChange(key === "ArrowRight" ? "right" : "left");
            event.preventDefault();
            break;
          // case 'ArrowUp':
          // case 'ArrowDown':
          //   // onSegmentValueChange?.(event);
          //   event.preventDefault();
          //   break;
          case "Backspace":
            onSegmentValueRemove();
            event.preventDefault();
            break;

          case key.match(/\d/)?.input:
            onSegmentNumberValueChange(key);
            event.preventDefault();
            break;
          case key.match(/[a-z]/)?.[0]:
            onSegmentPeriodValueChange(key);
            event.preventDefault();
            break;
        }
      },
      [],
    );

    const [isFocused, setIsFocused] = useState(false);
    return (
      <div
        className={cn(
          "flex h-10 items-center justify-start rounded-md border border-input bg-input dark:bg-input/30 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground  disabled:cursor-not-allowed disabled:opacity-50",
          isFocused ? "outline-none ring-2 ring-ring ring-offset-2" : "",
          options.hideCalendarIcon && "ps-2",
          options.className,
        )}
      >
        {!options.hideCalendarIcon && (
          <Button
            ref={ref}
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Choose date"
            aria-controls={options["aria-controls"]}
            aria-expanded={options["aria-expanded"]}
            aria-haspopup={options["aria-haspopup"]}
            onClick={options.onCalendarClick ?? options.onClick}
          >
            <CalendarIcon className="size-4 text-muted-foreground" />
          </Button>
        )}
        <input
          ref={mergeRefs(inputRef)}
          className="font-mono flex-grow min-w-0 bg-transparent py-1 pe-2 text-sm focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
          onFocus={() => setIsFocused(true)}
          onBlur={() => {
            setIsFocused(false);
            setValidationOpen(false);
          }}
          onClick={onClick}
          onKeyDown={onKeyDown}
          value={inputStr}
          placeholder={formatStr}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          onInvalid={(event) => {
            // A native validation bubble can cover Update after a segment edit.
            event.preventDefault();
            const field = event.currentTarget;
            const firstInvalid = Array.from(
              field.form?.elements ?? [field],
            ).find(
              (control) =>
                (control instanceof HTMLInputElement ||
                  control instanceof HTMLSelectElement ||
                  control instanceof HTMLTextAreaElement) &&
                control.willValidate &&
                !control.validity.valid,
            );
            if (firstInvalid === field) {
              field.focus();
              setValidationOpen(true);
            }
          }}
          onChange={() => {}}
          disabled={options.disabled}
          spellCheck={false}
        />
        <div className="me-3">
          {inputValue ? (
            !!options.hideValidationIcon && (
              <CircleCheck className="size-4 text-green-500" />
            )
          ) : (
            <TooltipProvider>
              <Tooltip open={validationOpen} onOpenChange={setValidationOpen}>
                <TooltipTrigger
                  id={errorId}
                  aria-label={invalidDateMessage}
                  className="flex items-center justify-center"
                >
                  <CircleAlert
                    className={cn(
                      "size-4",
                      invalid && "text-destructive-foreground",
                    )}
                  />
                </TooltipTrigger>
                <TooltipContent className="max-w-64">
                  <p>{invalidDateMessage}</p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
          {endAdornment}
        </div>
      </div>
    );
  },
);

DateTimeInput.displayName = "DateTimeInput";

export { DateTimeInput };

interface Segment {
  type: SegmentType;
  symbols: string;
  index: number;
  value: string;
}

function formatSegments(segments: Segment[]) {
  return segments
    .map((segment) =>
      segment.value
        ? segment.value.padStart(segment.symbols.length, "0")
        : segment.symbols,
    )
    .join("");
}

// Parse format tokens without applying a host time-zone transition. Temporal
// resolves the complete wall-clock fields in the requested zone below.
const parseReference = new TZDate(2000, 0, 1, "UTC");

function parseSegments(
  segments: Segment[],
  formatStr: string,
  value?: Date,
  timezone?: string,
) {
  if (
    !segments.length ||
    segments.some((segment) => segment.type !== "space" && !segment.value)
  ) {
    return;
  }
  const text = formatSegments(segments);
  const reference = transpose(
    value ?? new TZDate(Date.now(), timezone),
    parseReference,
  );
  const date = parse(text, formatStr, reference);
  if (!isValid(date) || format(date, formatStr) !== text) return;
  const year = date.getFullYear();
  if (year <= 1900 || year >= 2100) return;
  const zoned = inputTime(
    {
      year,
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
      second: date.getSeconds(),
      millisecond: date.getMilliseconds(),
    },
    value,
    timezone,
  );
  return zoned && new Date(zoned.epochMilliseconds);
}

function parseFormat(formatStr: string, value?: Date) {
  const views: Segment[] = [];
  let lastPattern: SegmentType = "space";
  let symbols = "";
  let patternIndex = 0;
  let index = 0;
  for (const c of formatStr) {
    const pattern = segmentConfigs.find((p) => p.symbols.includes(c))!;
    if (!pattern) continue;
    if (pattern.type !== lastPattern) {
      symbols &&
        views.push({
          type: lastPattern,
          symbols,
          index: patternIndex,
          value: value ? format(value, symbols) : "",
        });
      lastPattern = pattern?.type || "";
      symbols = c;
      patternIndex = index;
    } else {
      symbols += c;
    }
    index++;
  }
  symbols &&
    views.push({
      type: lastPattern,
      symbols,
      index: patternIndex,
      value: value ? format(value, symbols) : "",
    });
  return views;
}

const isAndroid = () => /Android/i.test(navigator.userAgent);

function setSelection(
  ref: React.RefObject<HTMLInputElement | null>,
  segment?: Segment,
) {
  if (!ref.current || !segment) return;
  safeSetSelection(
    ref.current,
    segment.index,
    segment.index + segment.symbols.length,
  );
}

function safeSetSelection(
  element: HTMLInputElement,
  selectionStart: number,
  selectionEnd: number,
) {
  requestAnimationFrame(() => {
    if (document.activeElement === element) {
      if (isAndroid()) {
        requestAnimationFrame(() => {
          element.setSelectionRange(selectionStart, selectionEnd, "none");
        });
      } else {
        element.setSelectionRange(selectionStart, selectionEnd, "none");
      }
    }
  });
}
// sourced from https://github.com/huybuidac/shadcn-datetime-picker/blob/main/components/datetime-input.tsx#L693
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function useEventCallback<T extends (...args: any[]) => unknown>(
  fn: T,
  deps: React.DependencyList,
) {
  const ref = useRef(fn);
  useIsomorphicLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: Parameters<T>) => {
    return ref.current?.(...args);
  }, deps);
}

export const useIsomorphicLayoutEffect =
  typeof document !== "undefined" ? useLayoutEffect : useEffect;
