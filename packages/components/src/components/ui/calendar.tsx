"use client";

import { DayPicker, type DayPickerProps } from "@daypicker/react";

import { cn } from "@lyricova/components/utils";
import { buttonVariants } from "@lyricova/components/components/ui/button";

const navigationButton = cn(
  buttonVariants({ variant: "outline", size: "icon-sm" }),
  "size-7 bg-transparent p-0 opacity-50 hover:opacity-100 aria-disabled:pointer-events-none aria-disabled:opacity-25",
);

function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  ...props
}: DayPickerProps) {
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      className={cn("p-3", className)}
      classNames={{
        months: "relative flex w-fit flex-col gap-2 sm:flex-row",
        month: "flex flex-col gap-4",
        month_caption: "flex h-7 items-center justify-center",
        caption_label: "flex items-center gap-1 text-sm font-medium",
        dropdowns: "flex items-center gap-1",
        dropdown_root:
          "relative rounded-md focus-within:ring-2 focus-within:ring-ring",
        dropdown: "absolute inset-0 w-full cursor-pointer opacity-0",
        nav: "absolute inset-x-0 top-0 flex justify-between",
        button_previous: navigationButton,
        button_next: navigationButton,
        chevron: "size-4 fill-current",
        month_grid: "w-full border-collapse",
        weekdays: "flex",
        weekday:
          "text-muted-foreground rounded-md w-8 font-normal text-[0.8rem]",
        week: "mt-2 flex w-full",
        day: "relative size-8 p-0 text-center text-sm focus-within:z-20",
        day_button: cn(
          buttonVariants({ variant: "ghost" }),
          "size-8 p-0 font-normal",
        ),
        selected: "rounded-md bg-primary text-primary-foreground",
        range_start: "rounded-e-none",
        range_end: "rounded-s-none",
        range_middle:
          "aria-selected:rounded-none aria-selected:bg-accent aria-selected:text-accent-foreground",
        today: "rounded-md bg-accent text-accent-foreground",
        outside: "text-muted-foreground opacity-50",
        disabled: "text-muted-foreground",
        hidden: "invisible",
        ...classNames,
      }}
      {...props}
    />
  );
}

export { Calendar };
