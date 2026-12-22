import { Button } from "@lyricova/components/components/ui/button";
import { memo } from "react";
import { useLyricsStore } from "./state/editorState";
import { getExtrapolation } from "./state/taggingSlice";

export const ExtrapolationControls = memo(function ExtrapolationControls() {
  const lyrics = useLyricsStore((s) => s.lyrics);
  const tags = useLyricsStore((s) => s.tagging.extrapolateTags);
  const apply = useLyricsStore((s) => s.tagging.applyExtrapolation);
  const result = getExtrapolation(lyrics, tags);

  return (
    <div className="flex items-center gap-2 mb-1 p-1">
      <span className="my-2 text-sm" role="status">
        Marks: {tags.filter((tag) => tag != null).length}.{" "}
        {result ? (
          <span className="font-serif">
            <i>y</i> = {result.m.toFixed(3)}
            <i>x</i> + {result.b.toFixed(3)}
          </span>
        ) : (
          "Mark at least two lines with distinct timestamps in playback order."
        )}
      </span>
      <Button variant="outline" size="sm" disabled={!result} onClick={apply}>
        Apply
      </Button>
    </div>
  );
});
