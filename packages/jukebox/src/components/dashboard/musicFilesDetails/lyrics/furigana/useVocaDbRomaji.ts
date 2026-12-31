import { useQuery } from "@apollo/client/react";
import { graphql } from "@lyricova/components/gql";

const VOCADB_LYRICS_QUERY = graphql(`
  query FuriganaRomajiVocaDbLyrics($id: Int!) {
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

/** The romanized lyrics of a song on VocaDB, or an empty string. */
export function useVocaDbRomaji(songId: number): string {
  const { data } = useQuery(VOCADB_LYRICS_QUERY, {
    variables: { id: songId },
    skip: songId === 0,
  });
  const romanized = data?.vocaDBLyrics.find(
    ({ translationType }) => translationType === "Romanized",
  );
  return romanized?.value ?? "";
}
