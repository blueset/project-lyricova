import { Button } from "@lyricova/components/components/ui/button";
import { Textarea } from "@lyricova/components/components/ui/textarea";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@lyricova/components/components/ui/toggle-group";
import { ButtonGroup } from "@lyricova/components/components/ui/button-group";
import type { ChangeEvent } from "react";
import { useCallback, useMemo, useState } from "react";
import { FURIGANA, Lyrics } from "lyrics-kit/core";
import { toast } from "sonner";
import { useApolloClient } from "@apollo/client/react";
import { useLyricsStore } from "./state/editorState";
import { useShallow } from "zustand/shallow";
import { graphql } from "@lyricova/components/gql";
import { useLyricOperation } from "./useLyricOperation";

const KARAOKE_TRANSLITERATION_QUERY = graphql(`
  query EditPlainLyricsKaraoke($text: String!) {
    transliterate(text: $text) {
      karaoke(language: "ja")
    }
  }
`);

export default function EditPlainLyrics() {
  const { lyrics, setLyrics, lrcx } = useLyricsStore(
    useShallow((s) => ({
      lrcx: s.lrcx,
      lyrics: s.lrc,
      setLyrics: s.setLrc,
    })),
  );

  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setLyrics(event.target.value);
    },
    [setLyrics],
  );

  const languages = useMemo(() => {
    return lrcx ? new Lyrics(lrcx).translationLanguages : [];
  }, [lrcx]);
  const [selectedLanguageIdx, setSelectedLanguageIdx] = useState(0);
  const apolloClient = useApolloClient();
  const { begin, cancel } = useLyricOperation();

  const copyFromLRCX = useCallback(
    (useFurigana: boolean) => () => {
      try {
        const parsed = new Lyrics(lrcx);
        setLyrics(
          parsed.toPlainLRC({
            lineOptions: {
              useFurigana,
              translationLanguage: languages[selectedLanguageIdx],
            },
          }),
        );
      } catch (e) {
        toast.error(`Error while copying: ${e}`);
      }
    },
    [lrcx, setLyrics, languages, selectedLanguageIdx],
  );

  const copyFromLRCXWithSmartFurigana = useCallback(async () => {
    const job = begin();
    try {
      const parsed = new Lyrics(lrcx);
      const result = await apolloClient.query({
        query: KARAOKE_TRANSLITERATION_QUERY,
        context: {
          fetchOptions: { signal: job.signal },
          queryDeduplication: false,
        },
        variables: { text: parsed.lines.map((v) => v.content).join("\n") },
      });
      if (!job.current()) {
        if (!job.signal.aborted) toast.error("Lyrics changed during copy.");
        return;
      }
      if (result.data) {
        result.data.transliterate.karaoke.forEach((v, idx) => {
          const line = parsed.lines[idx];
          if (!line || v.length < 1) return;
          const { tags } = v.reduce<{
            len: number;
            tags: [string, [number, number]][];
          }>(
            ({ len, tags }, [base, furigana]) => {
              if (base === furigana) return { len: len + base.length, tags };
              else {
                tags.push([furigana, [len, len + base.length]]);
                return { len: len + base.length, tags };
              }
            },
            { len: 0, tags: [] },
          );
          if (line.attachments?.content?.[FURIGANA]?.attachment?.length) {
            line.attachments.content[FURIGANA].attachment =
              line.attachments.content[FURIGANA].attachment.filter(
                (label) =>
                  tags.findIndex(
                    (tag) =>
                      tag[0] === label.content &&
                      tag[1][0] === label.range[0] &&
                      tag[1][1] === label.range[1],
                  ) < 0,
              );
          }
        });
        setLyrics(
          parsed.toPlainLRC({
            lineOptions: {
              useFurigana: true,
              translationLanguage: languages[selectedLanguageIdx],
            },
          }),
        );
      }
    } catch (e) {
      if (!job.signal.aborted) toast.error(`Error while copying: ${e}`);
    }
  }, [apolloClient, begin, languages, lrcx, selectedLanguageIdx, setLyrics]);

  return (
    <>
      <div className="flex flex-col gap-4 h-full">
        <div className="flex md:flex-row flex-col gap-4">
          <div>
            <span className="block mb-2 text-muted-foreground text-xs uppercase tracking-wider">
              Copy from
            </span>
            <ButtonGroup className="mb-2">
              <Button
                variant="outline"
                disabled={!lrcx}
                onClick={copyFromLRCX(false)}
                type="button"
              >
                LRCX
              </Button>
              <Button
                variant="outline"
                disabled={!lrcx}
                onClick={copyFromLRCX(true)}
                type="button"
              >
                LRCX with Furigana
              </Button>
              <Button
                variant="outline"
                disabled={!lrcx}
                onClick={copyFromLRCXWithSmartFurigana}
                type="button"
              >
                LRCX with Smart Furigana
              </Button>
            </ButtonGroup>
          </div>
          {languages.length ? (
            <div>
              <span className="block mb-2 text-muted-foreground text-xs uppercase tracking-wider">
                Translation Language
              </span>
              <ToggleGroup type="single" value={`${selectedLanguageIdx}`}>
                {languages.map((v, idx) => (
                  <ToggleGroupItem
                    key={idx}
                    value={`${idx}`}
                    onClick={() => {
                      cancel();
                      setSelectedLanguageIdx(idx);
                    }}
                  >
                    {v || "Unknown"}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          ) : null}
        </div>
        <Textarea
          id="lyrics-source"
          className="h-full font-mono resize-none grow"
          placeholder="Lyrics source"
          value={lyrics || ""}
          onChange={handleChange}
          lang="ja"
        />
      </div>
    </>
  );
}
