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
import { produce } from "immer";
import { offsetOf, retime } from "../lyricTime";
import { Button } from "@lyricova/components/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@lyricova/components/components/ui/dialog";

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
  const [review, setReview] = useState<{
    job: ReturnType<typeof begin>;
    before: LyricsJSON;
    after: LyricsJSON;
    accepted: number[];
  } | null>(null);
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
      const after = produce(lyrics, (draft) => applyResult(draft, result));
      const accepted = after.lines.flatMap((line, index) => {
        if (line === lyrics.lines[index]) return [];
        const taps = line.attachments.tags?.values.flat() ?? [];
        if (
          taps.length < 2 ||
          taps.some(
            (t, i) => !Number.isFinite(t) || t < 0 || (i && t < taps[i - 1]),
          )
        )
          throw new Error(`Invalid timing at line ${index + 1}`);
        return [index];
      });
      if (!accepted.length) throw new Error("No lines matched the alignment.");
      setReview({ job, before: lyrics, after, accepted });
    } catch (error) {
      toast.error(`Error while aligning: ${error}`);
    } finally {
      setProgress(null);
    }
  }

  return (
    <HoverCard>
      {review && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setReview(null);
          }}
        >
          <DialogContent>
            <DialogTitle>
              Review {label} alignment · {review.accepted.length} selected
            </DialogTitle>
            <div className="max-h-80 overflow-auto">
              {review.after.lines.map((line, i) => {
                const old = review.before.lines[i];
                const matched = line !== old;
                return (
                  <label key={i} className="block">
                    <input
                      type="checkbox"
                      disabled={!matched}
                      checked={review.accepted.includes(i)}
                      onChange={(e) =>
                        setReview({
                          ...review,
                          accepted: e.target.checked
                            ? [...review.accepted, i]
                            : review.accepted.filter((n) => n !== i),
                        })
                      }
                    />
                    {i + 1}. {line.content} ·{" "}
                    {matched
                      ? `${old.attachments.tt?.tags.length ?? 0} → ${line.attachments.tt?.tags.length} marks`
                      : "Skipped: missing or mismatched syllables"}
                  </label>
                );
              })}
            </div>
            <Button
              disabled={!review.accepted.length}
              onClick={() => {
                if (!review.job.current()) {
                  toast.error("Lyrics changed during alignment.");
                  setReview(null);
                  return;
                }
                useLyricsStore.getState().commitEdit("alignment", (doc) => {
                  const offset = offsetOf(doc);
                  for (const i of review.accepted)
                    doc.lines[i] = retime(
                      review.after.lines[i],
                      (ms) => ms + offset,
                    );
                });
                setReview(null);
                toast.success("Alignment completed");
              }}
            >
              Apply alignment
            </Button>
            <Button variant="outline" onClick={() => setReview(null)}>
              Cancel
            </Button>
          </DialogContent>
        </Dialog>
      )}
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
