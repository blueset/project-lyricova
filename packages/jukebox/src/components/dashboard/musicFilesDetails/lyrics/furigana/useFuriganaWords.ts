import { useQuery } from "@apollo/client/react";
import { graphql } from "@lyricova/components/gql";
import type { FuriganaWord } from "@lyricova/components/gql/schema";
import { useEffect } from "react";
import { toast } from "sonner";

export const FURIGANA_WORDS_QUERY = graphql(`
  query EditFuriganaWords($text: String!, $fileId: Int!) {
    transliterate(text: $text) {
      furiganaWords(fileId: $fileId) {
        leftIndex
        rightIndex
        readings {
          segments
          songs
          share
          disputed
        }
      }
    }
  }
`);

const noWords: FuriganaWord[][] = [];

/**
 * The words in a file's lyrics that get furigana, and the ways to read them.
 * What is saved for the file doesn't count as one of your songs.
 */
export function useFuriganaWords(
  text: string,
  fileId: number,
): FuriganaWord[][] {
  const { data, error } = useQuery(FURIGANA_WORDS_QUERY, {
    variables: { text, fileId },
    skip: !text,
    // Generating furigana for the same text would replace this in the cache.
    fetchPolicy: "no-cache",
  });
  useEffect(() => {
    if (error) toast.error(`Can't find other readings: ${error.message}`);
  }, [error]);
  return data?.transliterate.furiganaWords ?? noWords;
}
