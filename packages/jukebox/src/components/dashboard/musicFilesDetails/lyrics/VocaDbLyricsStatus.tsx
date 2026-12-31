import { Button } from "@lyricova/components/components/ui/button";
import type { useVocaDbLyrics } from "./useVocaDbLyrics";

export function VocaDbLyricsStatus({
  snapshot,
  refresh,
  refreshing,
  error,
}: ReturnType<typeof useVocaDbLyrics>) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {snapshot && (
        <span>
          {snapshot.provider} #{snapshot.sourceId}
          {snapshot.fromOriginal ? " (original)" : ""} ·{" "}
          {snapshot.entries.length} entries · Last checked:{" "}
          {snapshot.checkedAt
            ? new Date(snapshot.checkedAt).toLocaleString()
            : "Unknown"}
        </span>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={refreshing}
        onClick={refresh}
      >
        {refreshing ? "Refreshing…" : "Refresh lyrics only"}
      </Button>
      {error && (
        <span role="alert">
          {snapshot ? "Stored copy may be stale. " : ""}
          {error}
        </span>
      )}
    </div>
  );
}
