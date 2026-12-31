import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@lyricova/components/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
} from "@lyricova/components/components/ui/dialog";
import { useLyricsStore } from "./state/editorState";
import { inspectSource } from "./diagnostics";
import { editLines } from "./lineEdits";
import type { Format, Stamp } from "./state/sliceTypes";
import RecoveryDraftDiff from "./RecoveryDraftDiff";

export function useLineReview() {
  const [review, setReview] = useState<{
    before: string;
    after: string;
    format: Format;
    stamp: Stamp;
    label: string;
  } | null>(null);
  function preview(
    label: string,
    change: (raw: string) => string,
    format: Format = "lrcx",
  ) {
    try {
      useLyricsStore.getState().flushPendingEdits();
      const state = useLyricsStore.getState();
      const before = state[format];
      const after = change(before);
      if (after === before) {
        toast.info("No changes needed.");
        return;
      }
      const error = inspectSource(
        after,
        format,
        state.stamp.revision,
      ).issues.find((i) => i.severity === "error");
      if (error) throw new Error(error.message);
      setReview({ before, after, label, format, stamp: state.stamp });
    } catch (error) {
      toast.error(`Cannot apply ${label}: ${error}`);
    }
  }
  const dialog = review && (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) setReview(null);
      }}
    >
      <DialogContent className="max-h-[85dvh] overflow-auto sm:max-w-3xl">
        <DialogTitle>Review {review.label}</DialogTitle>
        <RecoveryDraftDiff
          title={review.format.toUpperCase()}
          savedValue={review.before}
          draftValue={review.after}
        />
        <pre className="max-h-80 overflow-auto whitespace-pre-wrap">
          {review.after}
        </pre>
        <DialogFooter>
          <Button variant="outline" onClick={() => setReview(null)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              const state = useLyricsStore.getState();
              if (state.isCurrent(review.stamp))
                state.commitSource(review.label, review.format, review.after);
              else toast.error("Lyrics changed. Review again.");
              setReview(null);
            }}
          >
            Apply changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { preview, dialog };
}

export function LineEditReview() {
  const { preview, dialog } = useLineReview();
  const [separator, setSeparator] = useState("");
  const [at, setAt] = useState("");
  function start(kind: "split" | "merge") {
    const [index, column] =
      useLyricsStore.getState().inlineTagging.cursorPosition;
    preview(kind, (raw) => {
      const error = inspectSource(raw, "lrcx", 0).issues.find(
        (i) => i.severity === "error",
      );
      if (error) throw new Error(error.message);
      return editLines(
        raw,
        kind === "merge"
          ? { kind, index, separator }
          : { kind, index, column, atMs: at ? Number(at) : undefined },
        useLyricsStore.getState().lyrics,
      );
    });
  }
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => start("split")}>
        Split here
      </Button>
      <input
        type="number"
        min="0"
        className="w-28 border p-1"
        placeholder="Auto (ms)"
        aria-label="Split time in file milliseconds"
        value={at}
        onChange={(e) => setAt(e.target.value)}
      />
      <Button size="sm" variant="outline" onClick={() => start("merge")}>
        Merge with next
      </Button>
      <select
        aria-label="Merge separator"
        value={separator}
        onChange={(e) => setSeparator(e.target.value)}
      >
        <option value="">No space</option>
        <option value=" ">Space</option>
      </select>
      {dialog}
    </>
  );
}
