import { useStreamResult } from "@/hooks/useStreamResult";
import {
  HoverCard,
  HoverCardTrigger,
  HoverCardContent,
} from "@lyricova/components/components/ui/hover-card";
import { Progress } from "@lyricova/components/components/ui/progress";
import { ProgressButton } from "@lyricova/components/components/ui/progress-button";
import {
  TooltipTrigger,
  TooltipContent,
  Tooltip,
} from "@lyricova/components/components/ui/tooltip";
import { DOTS, TAGS, TIME_TAG, type LyricsJSON } from "lyrics-kit/core";
import { useState } from "react";
import { toast } from "sonner";
import { useLyricsStore } from "../state/editorState";
import { useLyricOperation } from "../useLyricOperation";

export function setLineTags(
  line: LyricsJSON["lines"][number],
  tags: number[][],
  startOffset: number,
) {
  line.position = startOffset;
  line.attachments[TAGS] = { type: "number_2d_array", values: tags };
  const dots = tags.map((t) => t.length);
  const lastDot = dots.findLastIndex((count) => count === 1);
  if (lastDot >= 0) dots[lastDot] = -1;
  line.attachments[DOTS] = { type: "number_array", values: dots };
  line.attachments[TIME_TAG] = {
    type: "time_tag",
    tags: tags.flatMap((times, index) =>
      times.length ? [{ index, timeTag: times[0] - startOffset }] : [],
    ),
  };
}

interface Props {
  fileId: number;
  label: string;
  tooltip: string;
  url: string;
  formatLyrics: (lyrics: LyricsJSON) => string;
  applyResult: (lyrics: LyricsJSON, result: unknown) => void;
}

export function InlineAlignmentButton({
  fileId,
  label,
  tooltip,
  url,
  formatLyrics,
  applyResult,
}: Props) {
  const { run, loading } = useStreamResult();
  const { begin } = useLyricOperation();
  const [progress, setProgress] = useState<{
    status: string;
    progress?: number;
  } | null>(null);

  async function handleGenerateTagging() {
    const job = begin();
    const lyrics = useLyricsStore.getState().lyrics;
    if (!lyrics?.lines.length) {
      toast.error("No valid lyrics available for tagging.");
      return;
    }

    try {
      const result = await run(
        url,
        { fileId, lyrics: formatLyrics(lyrics) },
        (message) => {
          if (message.type === "progress") {
            setProgress({
              status: typeof message.status === "string" ? message.status : "",
              progress:
                typeof message.progress === "number"
                  ? message.progress
                  : undefined,
            });
          } else if (message.type === "result") {
            return message.result;
          }
        },
      );
      if (result === undefined) return;
      if (!job.current()) {
        throw new Error("Lyrics changed during alignment.");
      }
      // Use one Immer draft so a bad later line can't leave partial tags.
      useLyricsStore.setState((state) => {
        if (state.lyrics) applyResult(state.lyrics, result);
      });
      useLyricsStore.getState().generate();
      toast.success("Alignment completed");
    } catch (error) {
      toast.error(`Error while aligning: ${error}`);
    } finally {
      setProgress(null);
    }
  }

  return (
    <HoverCard>
      <Tooltip>
        <HoverCardTrigger>
          <TooltipTrigger asChild>
            <ProgressButton
              size="sm"
              variant="outline"
              onClick={handleGenerateTagging}
              progress={loading ? (progress?.progress ?? true) : false}
            >
              {label}
            </ProgressButton>
          </TooltipTrigger>
        </HoverCardTrigger>
        <TooltipContent>{tooltip}</TooltipContent>
      </Tooltip>
      {progress && (
        <HoverCardContent
          className="p-4 w-auto max-w-[80ch] overflow-y-auto max-h-(--radix-hover-card-content-available-height)"
          side="bottom"
        >
          <p className="font-mono whitespace-pre-wrap">{progress.status}</p>
          {progress.progress !== undefined && (
            <Progress
              value={progress.progress}
              max={100}
              className="w-full mt-2"
            />
          )}
        </HoverCardContent>
      )}
    </HoverCard>
  );
}
