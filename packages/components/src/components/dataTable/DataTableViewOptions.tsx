"use client";

import { DropdownMenuTrigger } from "@radix-ui/react-dropdown-menu";
import type { Table, RowData } from "@tanstack/react-table";
import type { DataTableFeatures } from "./DataTable";
import { Settings2 } from "lucide-react";

import { Button } from "@lyricova/components/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@lyricova/components/components/ui/dropdown-menu";

interface DataTableViewOptionsProps<
  TData extends RowData,
  TMeta extends object,
> {
  table: Table<DataTableFeatures<TMeta>, TData>;
}

export function DataTableViewOptions<
  TData extends RowData,
  TMeta extends object,
>({ table }: DataTableViewOptionsProps<TData, TMeta>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label="View columns"
          variant="outline"
          size="sm"
          className="ml-auto h-8 flex"
        >
          <Settings2 />
          <span className="hidden md:inline"> View</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[150px]">
        <DropdownMenuLabel>Toggle columns</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {table
          .getAllColumns()
          .filter(
            (column) =>
              typeof column.accessorFn !== "undefined" && column.getCanHide(),
          )
          .map((column) => {
            return (
              <DropdownMenuCheckboxItem
                key={column.id}
                className="capitalize"
                checked={column.getIsVisible()}
                onCheckedChange={(value) => column.toggleVisibility(!!value)}
              >
                {column.id}
              </DropdownMenuCheckboxItem>
            );
          })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
