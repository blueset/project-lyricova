import { useCallback, useEffect, useState, useRef } from "react";
import { useMediaHandoff } from "../useEditorTransport";
import { toast } from "sonner";
import { useApolloClient } from "@apollo/client/react";
import EditFuriganaLine from "./EditFuriganaLine";
import { FuriganaLineButton } from "./FuriganaLineButton";
import { CheckSquare, Scissors, Wand2 } from "lucide-react";
import { FURIGANA_WORDS_QUERY, useFuriganaWords } from "./useFuriganaWords";
import { useVocaDbLyrics } from "../useVocaDbLyrics";
import { VocaDbLyricsStatus } from "../VocaDbLyricsStatus";
import { ReadingPicker, type PickerTarget } from "./ReadingPicker";
import { settleDisputes } from "./wordReadings";
import { ApplyAllFurigana } from "./ApplyAllFurigana";
import { planRubySplit, validLabels } from "./planRubySplit";
import type { RangeAttributeLabelJSON } from "lyrics-kit/core";
import { Button } from "@lyricova/components/components/ui/button";
import { Toggle } from "@lyricova/components/components/ui/toggle";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@lyricova/components/components/ui/tooltip";
import { useLyricsStore } from "../state/editorState";
import { useLyricOperation } from "../useLyricOperation";
import { useShallow } from "zustand/shallow";
import { graphql } from "@lyricova/components/gql";
import { FURIGANA } from "lyrics-kit/core";

const KARAOKE_TRANSLITERATION_QUERY = graphql(`
  query EditFuriganaKaraoke($text: String!) {
    transliterate(text: $text) {
      karaoke(language: "ja")
    }
  }
`);

const currentLyrics = () => useLyricsStore.getState().lyrics;
const textOf = (lines: { content: string }[]) =>
  lines.map(({ content }) => content).join("\n");

interface Props {
  fileId: number;
  songId?: number;
}

export default function EditFurigana({ fileId, songId }: Props) {
  const playerRef = useRef<HTMLAudioElement>(null);
  useMediaHandoff(playerRef);
  const {
    lyricsLineCount,
    lyricsText,
    setFurigana,
    selectedLine,
    autoApplyIdentical,
    setAutoApplyIdentical,
    setVocaDbRomaji,
    setWords,
  } = useLyricsStore(
    useShallow((state) => ({
      lyricsLineCount: state.lyrics?.lines.length || 0,
      lyricsText: state.lyrics?.lines.map((v) => v.content).join("\n") ?? "",
      setFurigana: state.furigana.setFurigana,
      selectedLine: state.furigana.selectedLine,
      autoApplyIdentical: state.furigana.autoApplyIdentical,
      setAutoApplyIdentical: state.furigana.setAutoApplyIdentical,
      setVocaDbRomaji: state.furigana.setVocaDbRomaji,
      setWords: state.furigana.setWords,
    })),
  );
  const apolloClient = useApolloClient();
  const provider = useVocaDbLyrics(songId);
  const vocaDbRomaji =
    provider.snapshot?.entries.find((e) => e.translationType === "Romanized")
      ?.value ?? "";
  useEffect(() => {
    setVocaDbRomaji(vocaDbRomaji);
  }, [vocaDbRomaji, setVocaDbRomaji]);
  const words = useFuriganaWords(lyricsText, fileId);
  useEffect(() => {
    setWords(words);
  }, [words, setWords]);

  const [target, setTarget] = useState<PickerTarget | null>(null);
  const togglePicker = useCallback((next: PickerTarget) => {
    setTarget((shown) => (shown?.anchor === next.anchor ? null : next));
  }, []);

  const { begin } = useLyricOperation();
  const [cuts, setCuts] = useState<{
    job: ReturnType<typeof begin>;
    rows: Map<number, RangeAttributeLabelJSON[]>;
    summary: string;
  } | null>(null);
  const updateFurigana = useCallback(
    (job: ReturnType<typeof begin>, furigana: [string, string][][]) => {
      if (job.signal.aborted) return;
      if (job.current()) {
        setFurigana(furigana);
      } else {
        toast.error("The lyrics changed in the meantime. Please try again.");
      }
    },
    [setFurigana],
  );

  // Generate furigana
  const overwriteFurigana = useCallback(async () => {
    const job = begin();
    try {
      const lyrics = currentLyrics();
      const lines = lyrics?.lines ?? [];
      const result = await apolloClient.query({
        query: KARAOKE_TRANSLITERATION_QUERY,
        variables: { text: textOf(lines) },
        fetchPolicy: "network-only",
      });
      if (!result.data) return;
      const generated = result.data.transliterate.karaoke.map((line) =>
        line.map(([base, furigana]): [string, string] => [base, furigana]),
      );
      if (!vocaDbRomaji) {
        updateFurigana(job, generated);
        return;
      }
      // Readings that were written in the lyrics are no longer in their text.
      const generatedLines = generated.map((line) => ({
        content: line.map(([base]) => base).join(""),
      }));
      const { data } = await apolloClient.query({
        query: FURIGANA_WORDS_QUERY,
        variables: { text: textOf(generatedLines), fileId },
        fetchPolicy: "no-cache",
      });
      const found = data?.transliterate.furiganaWords ?? [];
      const openToChange = found.map((lineWords, i) =>
        lines[i].content === generatedLines[i].content ? lineWords : [],
      );
      updateFurigana(
        job,
        settleDisputes(generated, openToChange, vocaDbRomaji),
      );
    } catch (e) {
      console.error(`Error occurred while generating furigana: ${e}`, e);
      toast.error(`Error occurred while generating furigana: ${e}`);
    }
  }, [begin, apolloClient, updateFurigana, vocaDbRomaji, fileId]);

  const applyFuriganaMappings = useCallback(async () => {
    const job = begin();
    try {
      const lyrics = currentLyrics();
      const lines = lyrics?.lines ?? [];
      const result = await apolloClient.query({
        query: KARAOKE_TRANSLITERATION_QUERY,
        variables: { text: textOf(lines) },
        fetchPolicy: "network-only",
      });
      const data = result.data;
      if (data) {
        if (job.signal.aborted) return;
        if (!job.current()) {
          toast.error("The lyrics changed in the meantime. Please try again.");
          return;
        }
        const rows = new Map<number, RangeAttributeLabelJSON[]>();
        const totals = { ready: 0, ambiguous: 0, indivisible: 0, invalid: 0 };
        const { romajiMatching } = useLyricsStore.getState().furigana;
        lines.forEach((line, index) => {
          const labels = line.attachments[FURIGANA]?.attachment ?? [];
          if (!validLabels(line.content, labels)) {
            totals.invalid += labels.length;
            return;
          }
          const info = {
            content: line.content,
            labels,
            words: words[index] ?? [],
            comparison: romajiMatching[index] ?? [],
          };
          const next = labels.flatMap((label) => {
            const split = planRubySplit(
              info,
              label,
              data.transliterate.karaoke[index] ?? [],
            );
            totals[split.status]++;
            return split.labels;
          });
          if (next.length > labels.length) rows.set(index, next);
        });
        setCuts({
          job,
          rows,
          summary: Object.entries(totals)
            .map(([kind, n]) => `${n} ${kind}`)
            .join(" · "),
        });
      }
    } catch (e) {
      console.error(`Error occurred while applying furigana mappings: ${e}`, e);
      toast.error(`Error occurred while applying furigana mappings: ${e}`);
    }
  }, [begin, apolloClient, words]);

  return (
    <div className="gap-4 grid grid-cols-1 sm:grid-cols-12">
      <div className="top-0 left-0 z-10 sticky col-span-full">
        <audio
          ref={playerRef}
          className="w-full"
          src={`/api/files/${fileId}/file`}
          controls
        />
        {!!songId && <VocaDbLyricsStatus {...provider} />}
        {cuts && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {cuts.summary} · Lines:{" "}
            {[...cuts.rows.keys()].map((i) => i + 1).join(", ") || "none"}
            <Button
              disabled={!cuts.rows.size}
              size="sm"
              onClick={() => {
                if (!cuts.job.current()) {
                  toast.error("Lyrics changed. Review the cuts again.");
                  setCuts(null);
                  return;
                }
                const state = useLyricsStore.getState();
                state.commitEdit("Monoruby", (doc) => {
                  cuts.rows.forEach((attachment, index) => {
                    doc.lines[index].attachments[FURIGANA] = {
                      type: "range",
                      attachment,
                    };
                  });
                });
                state.furigana.refreshRomajiMatching();
                setCuts(null);
              }}
            >
              Apply cuts
            </Button>
            <Button variant="outline" size="sm" onClick={() => setCuts(null)}>
              Cancel
            </Button>
          </div>
        )}
      </div>
      <div className="top-18 left-0 z-10 sticky col-span-full sm:col-span-5 bg-background/50 backdrop-blur-lg h-fit">
        <div className="flex flex-wrap items-center">
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" onClick={overwriteFurigana}>
                  <Wand2 /> <span className="hidden md:inline">Generate</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>Overwrite with generated furigana</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" onClick={applyFuriganaMappings}>
                  <Scissors />{" "}
                  <span className="hidden md:inline">Monoruby</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                Split existing furigana using known mappings to create monoruby
                segments
              </TooltipContent>
            </Tooltip>

            <ApplyAllFurigana />

            <Tooltip>
              <TooltipTrigger asChild>
                <div>
                  <Toggle
                    variant="default"
                    pressed={autoApplyIdentical}
                    onPressedChange={setAutoApplyIdentical}
                  >
                    <CheckSquare />{" "}
                    <span className="hidden md:inline">Auto apply</span>
                  </Toggle>
                </div>
              </TooltipTrigger>
              <TooltipContent>
                Auto-apply furigana to identical lines
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>

        <div className="mt-4 mb-4">
          {selectedLine != null && selectedLine < lyricsLineCount && (
            <EditFuriganaLine index={selectedLine} onPick={togglePicker} />
          )}
        </div>
      </div>
      <div className="col-span-full sm:col-span-7">
        <div className="space-y-1">
          {Array(lyricsLineCount)
            .fill(null)
            .map((_, idx) => (
              <FuriganaLineButton key={idx} idx={idx} onPick={togglePicker} />
            ))}
        </div>
      </div>
      {target && (
        <ReadingPicker
          key={[target.lineIndex, ...target.range].join()}
          target={target}
          onClose={() =>
            setTarget((shown) => (shown === target ? null : shown))
          }
        />
      )}
    </div>
  );
}
