import type { ColumnDef } from "@tanstack/react-table";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { DataTableFeatures } from "./DataTable";
import { DataTable } from "./DataTable";
import { DataTableColumnHeader } from "./DataTableColumnHeader";

afterEach(cleanup);

type Track = { title: string; reading: string | null };

const columns: ColumnDef<DataTableFeatures, Track>[] = [
  {
    accessorKey: "title",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Title" />
    ),
    meta: { width: "2fr" },
  },
  { accessorKey: "reading", header: "Reading" },
];

describe("DataTable", () => {
  it("sorts numbered titles naturally and exposes the direction on the header", async () => {
    const user = userEvent.setup();
    const titles = [
      "Track 2",
      "Track 10",
      "Track 9007199254740992",
      "Track 9007199254740993",
    ];
    const data = titles.toReversed().map((title) => ({
      title,
      reading: null,
    }));
    render(<DataTable data={data} columns={columns} />);

    const visibleTitles = () =>
      screen
        .getAllByRole("cell", { name: /^Track / })
        .map((cell) => cell.textContent);
    const header = screen.getByRole("columnheader", { name: "Title" });
    const trigger = screen.getByRole("button", { name: "Title" });
    trigger.focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Asc" }));
    expect(header).toHaveAttribute("aria-sort", "ascending");
    expect(visibleTitles()).toEqual(titles);

    await user.click(trigger);
    await user.click(await screen.findByRole("menuitem", { name: "Desc" }));
    expect(header).toHaveAttribute("aria-sort", "descending");
    expect(visibleTitles()).toEqual(titles.toReversed());
  });

  it("resets pagination when filtering a column whose first value is null", async () => {
    const data = Array.from({ length: 101 }, (_, index) => ({
      title: `Track ${index}`,
      reading: index === 1 ? "かぜ" : null,
    }));
    render(<DataTable data={data} columns={columns} />);

    const next = screen.getByRole("button", { name: "Go to next page" });
    fireEvent.click(next);
    expect(screen.getByText("Track 100")).toBeVisible();
    fireEvent.change(screen.getByRole("textbox", { name: "Filter rows" }), {
      target: { value: "かぜ" },
    });
    expect(await screen.findByText("Page 1 of 1")).toBeVisible();
    expect(screen.getByText("Track 1")).toBeVisible();
    expect(next).toBeDisabled();
  });

  it("keeps the grid and empty row aligned with the visible columns", async () => {
    const user = userEvent.setup();
    render(
      <DataTable
        data={[]}
        columns={columns}
        columnVisibility={{ reading: false }}
      />,
    );

    const table = screen.getByRole("table");
    expect(table.style.gridTemplateColumns).toBe("2fr");
    expect(screen.getByText("No results.")).toHaveAttribute("colspan", "1");
    await user.click(screen.getByRole("button", { name: "View columns" }));
    await user.click(
      await screen.findByRole("menuitemcheckbox", { name: /reading/i }),
    );
    expect(table.style.gridTemplateColumns).toBe("2fr 1fr");
    expect(screen.getByText("No results.")).toHaveAttribute("colspan", "2");
  });

  it("passes fresh editing metadata to cells with stable column definitions", () => {
    type Features = DataTableFeatures<{ editing: string | null }>;
    const editable: ColumnDef<Features, Track>[] = [
      {
        accessorKey: "title",
        cell: ({ row, table }) =>
          table.options.meta?.editing === row.original.title ? (
            <input
              aria-label="Reading"
              defaultValue={row.original.reading ?? ""}
            />
          ) : (
            row.original.title
          ),
      },
    ];
    const data = [{ title: "風", reading: "かぜ" }];
    const { rerender } = render(
      <DataTable columns={editable} data={data} meta={{ editing: null }} />,
    );
    expect(screen.getByText("風")).toBeVisible();
    rerender(
      <DataTable columns={editable} data={data} meta={{ editing: "風" }} />,
    );
    expect(screen.getByRole("textbox", { name: "Reading" })).toHaveValue(
      "かぜ",
    );
  });
});
