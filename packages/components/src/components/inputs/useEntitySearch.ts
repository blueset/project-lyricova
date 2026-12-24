import { useEffect, useState } from "react";
import { fetchJson } from "../../utils/httpFetch";

type Entity = "albums" | "artists" | "songs";

interface Suggestion {
  id: undefined;
  name: string;
  sortOrder: string;
  vocaDBSuggestion?: boolean;
  utaiteDBSuggestion?: boolean;
}

async function suggestions(
  source: "vocadb" | "utaitedb",
  entity: Entity,
  query: string,
  signal: AbortSignal,
): Promise<Suggestion[]> {
  const { status, data } = await fetchJson<string[]>(
    `https://${source}.net/api/${entity}/names`,
    { query, nameMatchMode: "Auto" },
    signal,
  );
  if (status !== 200 || !data) return [];
  return data.map((name) => ({
    id: undefined,
    name,
    sortOrder: `"${name}"`,
    [source === "vocadb" ? "vocaDBSuggestion" : "utaiteDBSuggestion"]: true,
  }));
}

export function useEntitySearch<T>(
  text: string,
  entity: Entity,
  searchLocal: (text: string) => Promise<T[]>,
) {
  const [apolloResults, setApolloResults] = useState<T[]>();
  const [vocaDBResults, setVocaDBResults] = useState<Suggestion[]>();
  const [utaiteDBResults, setUtaiteDBResults] = useState<Suggestion[]>();
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    setApolloResults(undefined);
    setVocaDBResults(undefined);
    setUtaiteDBResults(undefined);
    setIsLoading(false);
    if (!text) return;

    const controller = new AbortController();
    const { signal } = controller;

    // Apollo can share a query between pickers. Discard late results without
    // cancelling another picker's request.
    async function load<R>(
      request: Promise<R[]>,
      publish: (rows: R[]) => void,
    ) {
      const rows = await request.catch(() => []);
      if (!signal.aborted) publish(rows);
    }

    const timer = setTimeout(async () => {
      setIsLoading(true);
      await Promise.all([
        load(searchLocal(text), setApolloResults),
        load(suggestions("vocadb", entity, text, signal), setVocaDBResults),
        load(suggestions("utaitedb", entity, text, signal), setUtaiteDBResults),
      ]);
      if (!signal.aborted) setIsLoading(false);
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, entity, searchLocal]);

  return {
    apolloResults: apolloResults ?? [],
    vocaDBResults: vocaDBResults ?? [],
    utaiteDBResults: utaiteDBResults ?? [],
    isLoading,
  };
}
