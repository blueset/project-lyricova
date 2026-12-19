"use client";

import { useMemo } from "react";
import type {
  ColumnDef,
  ColumnVisibilityState,
  RowData,
} from "@tanstack/react-table";
import {
  columnFilteringFeature,
  columnVisibilityFeature,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  globalFilteringFeature,
  metaHelper,
  rowPaginationFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_datetime,
  sortFn_text,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@lyricova/components/components/ui/table";
import { Input } from "@lyricova/components/components/ui/input";
import { DataTablePagination } from "./DataTablePagination";
import { DataTableViewOptions } from "./DataTableViewOptions";

const sortDirections = { asc: "ascending", desc: "descending" } as const;

function createFeatures<TMeta extends object>() {
  return tableFeatures({
    columnFilteringFeature,
    globalFilteringFeature,
    columnVisibilityFeature,
    rowSortingFeature,
    rowPaginationFeature,
    filteredRowModel: createFilteredRowModel(),
    sortedRowModel: createSortedRowModel(),
    paginatedRowModel: createPaginatedRowModel(),
    sortFns: {
      alphanumeric: sortFn_alphanumeric,
      basic: sortFn_basic,
      datetime: sortFn_datetime,
      text: sortFn_text,
    },
    columnMeta: metaHelper<{ width?: string }>(),
    tableMeta: metaHelper<TMeta>(),
  });
}

export type DataTableFeatures<TMeta extends object = object> = ReturnType<
  typeof createFeatures<TMeta>
>;

interface DataTableProps<TData extends RowData, TMeta extends object> {
  columns: ColumnDef<DataTableFeatures<TMeta>, TData>[];
  data: TData[];
  meta?: TMeta;
  columnVisibility?: ColumnVisibilityState;
  controls?: React.ReactNode;
}

export function DataTable<
  TData extends RowData,
  TMeta extends object = object,
>({
  columns,
  data,
  columnVisibility = {},
  controls,
  meta,
}: DataTableProps<TData, TMeta>) {
  const features = useMemo(() => createFeatures<TMeta>(), []);
  const table = useTable({
    features,
    data,
    columns,
    meta,
    // V9's default probe builds every cell when a column is entirely null.
    getColumnCanGlobalFilter(column) {
      if (!column.accessorFn) return false;
      if (
        "enableGlobalFilter" in column.columnDef &&
        column.columnDef.enableGlobalFilter === true
      ) {
        return true;
      }
      for (const row of column.table.getCoreRowModel().flatRows) {
        const value = row.getValue(column.id);
        if (value != null) {
          return typeof value === "string" || typeof value === "number";
        }
      }
      return false;
    },
    initialState: {
      columnVisibility,
      pagination: { pageIndex: 0, pageSize: 100 },
    },
  });
  const visibleColumns = table.getVisibleLeafColumns();
  const { rows } = table.getRowModel();

  return (
    <div className="flex flex-col gap-2 grow h-0">
      <div className="flex items-center justify-between gap-2">
        <Input
          aria-label="Filter rows"
          placeholder="Filter..."
          onChange={(event) => table.setGlobalFilter(event.target.value)}
          className="max-w-sm h-7 grow w-0"
        />
        <div className="flex items-center gap-2">
          {controls}
          <DataTableViewOptions table={table} />
        </div>
      </div>
      <div className="rounded-md border grow overflow-x-auto h-full [&>[data-slot=table-container]]:h-full">
        <Table
          className="grid h-full grid-rows-[auto_1fr]"
          style={{
            gridTemplateColumns: visibleColumns
              .map((column) => column.columnDef.meta?.width || "1fr")
              .join(" "),
          }}
        >
          <TableHeader className="grid col-span-full grid-cols-subgrid top-0 sticky bg-background">
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow
                className="grid col-span-full grid-cols-subgrid"
                key={headerGroup.id}
              >
                {headerGroup.headers.map((header) => {
                  const sort = header.column.getIsSorted();
                  return (
                    <TableHead
                      key={header.id}
                      scope="col"
                      aria-sort={sort ? sortDirections[sort] : undefined}
                      className="content-center"
                    >
                      {!header.isPlaceholder && (
                        <table.FlexRender header={header} />
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody className="grid col-span-full grid-cols-subgrid self-stretch items-start content-start">
            {rows.length ? (
              rows.map((row) => (
                <TableRow
                  className="grid col-span-full grid-cols-subgrid"
                  key={row.id}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell
                      key={cell.id}
                      className="truncate content-center"
                    >
                      <table.FlexRender cell={cell} />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow className="grid col-span-full grid-cols-subgrid">
                <TableCell
                  colSpan={visibleColumns.length}
                  className="h-24 text-center col-span-full content-center"
                >
                  No results.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      <DataTablePagination table={table} />
    </div>
  );
}
