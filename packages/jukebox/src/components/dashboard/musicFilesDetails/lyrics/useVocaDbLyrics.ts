import { useApolloClient, useQuery } from "@apollo/client/react";
import { graphql } from "@lyricova/components/gql";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

const SNAPSHOT = graphql(`
  query EditorVocaDBLyrics($id: Int!) {
    vocaDBLyricsSnapshot(id: $id) {
      requestedId
      provider
      sourceId
      fromOriginal
      checkedAt
      entries {
        id
        translationType
        cultureCodes
        source
        url
        value
      }
    }
  }
`);
const REFRESH = graphql(`
  mutation RefreshVocaDBLyrics($id: Int!) {
    refreshVocaDBLyrics(id: $id) {
      requestedId
      provider
      sourceId
      fromOriginal
      checkedAt
      entries {
        id
        translationType
        cultureCodes
        source
        url
        value
      }
    }
  }
`);
const LEGACY = graphql(`
  query EditorCachedLyrics($id: Int!) {
    vocaDBLyrics(id: $id) {
      id
      translationType
      cultureCodes
      source
      url
      value
    }
  }
`);

export function useVocaDbLyrics(songId: number | undefined, enabled = true) {
  const client = useApolloClient();
  const { data, error } = useQuery(SNAPSHOT, {
    variables: { id: songId ?? 0 },
    skip: !enabled || !songId,
  });
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const current = useRef<AbortController | null>(null);
  useEffect(() => {
    setFailed(null);
    setRefreshing(false);
    return () => {
      current.current?.abort();
    };
  }, [songId, enabled]);
  async function refresh() {
    if (!songId || refreshing) return;
    const controller = new AbortController();
    current.current = controller;
    setRefreshing(true);
    const variables = { id: songId };
    try {
      const result = await client.mutate({
        mutation: REFRESH,
        variables,
        fetchPolicy: "no-cache",
        context: { fetchOptions: { signal: controller.signal } },
      });
      if (controller.signal.aborted) return;
      const snapshot = result.data?.refreshVocaDBLyrics;
      if (!snapshot || snapshot.requestedId !== songId)
        throw new Error("Invalid provider response.");
      client.writeQuery({
        query: SNAPSHOT,
        variables,
        data: { vocaDBLyricsSnapshot: snapshot },
      });
      client.writeQuery({
        query: LEGACY,
        variables,
        data: { vocaDBLyrics: snapshot.entries },
      });
      setFailed(null);
    } catch (e) {
      if (controller.signal.aborted) return;
      setFailed(String(e));
      toast.error(`Lyrics refresh failed: ${e}`);
    } finally {
      if (!controller.signal.aborted) setRefreshing(false);
    }
  }
  return {
    snapshot: data?.vocaDBLyricsSnapshot,
    refresh,
    refreshing,
    error: failed ?? error?.message,
  };
}
