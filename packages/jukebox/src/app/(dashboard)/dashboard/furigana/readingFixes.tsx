"use client";
import { useApolloClient, useQuery } from "@apollo/client/react";
import { DataTable, DataTableColumnHeader } from "@lyricova/components";
import type { DataTableFeatures } from "@lyricova/components";
import {
  Alert,
  AlertDescription,
} from "@lyricova/components/components/ui/alert";
import { Badge } from "@lyricova/components/components/ui/badge";
import { Switch } from "@lyricova/components/components/ui/switch";
import { graphql } from "@lyricova/components/gql";
import type { FuriganaFixesQuery } from "@lyricova/components/gql/graphql";
import type { ColumnDef } from "@tanstack/react-table";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";

const GET_FURIGANA_FIXES_QUERY = graphql(`
  query FuriganaFixes {
    furiganaFixes {
      text
      engineReading
      reading
      contexts
      songs
      totalSongs
      listed
      enabled
    }
  }
`);

const SET_FURIGANA_FIX_MUTATION = graphql(`
  mutation SetFuriganaFix(
    $text: String!
    $engineReading: String!
    $reading: String!
    $enabled: Boolean!
  ) {
    setFuriganaFix(
      text: $text
      engineReading: $engineReading
      reading: $reading
      enabled: $enabled
    )
  }
`);

type FuriganaFix = FuriganaFixesQuery["furiganaFixes"][number];

const anyOf = new Intl.ListFormat("en", { type: "disjunction" });

function describeContexts(contexts: string[]) {
  if (!contexts.length) return "Anywhere";
  return `Before ${anyOf.format(
    contexts.map((next) => (next === "\n" ? "a line end" : next)),
  )}`;
}

/** Corrections learned from annotated songs, each of which can be turned off. */
export function ReadingFixes() {
  const apolloClient = useApolloClient();
  const { data, error, refetch } = useQuery(GET_FURIGANA_FIXES_QUERY);

  const setEnabled = useCallback(
    async ({ text, engineReading, reading }: FuriganaFix, enabled: boolean) => {
      try {
        await apolloClient.mutate({
          mutation: SET_FURIGANA_FIX_MUTATION,
          variables: { text, engineReading, reading, enabled },
        });
        await refetch();
      } catch (error) {
        console.error(error);
        toast.error(error instanceof Error ? error.message : String(error));
      }
    },
    [apolloClient, refetch],
  );

  const columns = useMemo<ColumnDef<DataTableFeatures, FuriganaFix>[]>(
    () => [
      {
        accessorKey: "text",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Text" />
        ),
      },
      {
        accessorKey: "engineReading",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Engine" />
        ),
      },
      {
        accessorKey: "reading",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Your songs" />
        ),
        cell: ({ row: { original: fix } }) => (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {fix.reading}
            {!fix.listed && <Badge variant="outline">Not in dictionary</Badge>}
          </div>
        ),
        meta: { width: "1.5fr" },
      },
      {
        id: "contexts",
        accessorFn: (fix) => describeContexts(fix.contexts),
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Applies" />
        ),
        cell: ({ getValue }) => (
          <div className="whitespace-normal">{getValue<string>()}</div>
        ),
      },
      {
        accessorKey: "songs",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Songs" />
        ),
        cell: ({ row: { original: fix } }) =>
          `${fix.songs} of ${fix.totalSongs}`,
      },
      {
        accessorKey: "enabled",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Use" />
        ),
        cell: ({ row: { original: fix } }) => (
          <Switch
            aria-label={`Read ${fix.text} as ${fix.reading}`}
            checked={fix.enabled}
            onCheckedChange={(enabled) => setEnabled(fix, enabled)}
          />
        ),
        meta: { width: "max-content" },
      },
    ],
    [setEnabled],
  );

  if (!data) {
    return (
      <Alert variant={error ? "destructive" : "default"}>
        <AlertDescription>{error ? `${error}` : "Loading..."}</AlertDescription>
      </Alert>
    );
  }

  const fixes = data.furiganaFixes;
  return (
    <>
      <p className="text-sm text-muted-foreground">
        When at least two of your songs, and 60% of those with the word, read it
        differently from the reading engine, new furigana follows your songs.
        Readings missing from the bundled dictionary are often artistic, so they
        start turned off.
      </p>
      <DataTable
        data={fixes}
        columns={columns}
        controls={
          <div className="text-sm text-muted-foreground">
            {fixes.filter(({ enabled }) => enabled).length} of {fixes.length}{" "}
            fixes on
          </div>
        }
      />
    </>
  );
}
