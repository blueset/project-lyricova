import { useEffect, useRef, useState } from "react";
import type { LyricsJSON } from "lyrics-kit/core";
import { useLyricsStore } from "./state/editorState";
import { previewTimeline } from "./previewTimeline";
import { buildWebVtt } from "./webVttCues";
import { useMediaHandoff } from "./useEditorTransport";

export default function LyricsPreviewPanel({
  fileId,
  source,
}: {
  fileId: number;
  source?: LyricsJSON;
}) {
  const track = useRef<HTMLTrackElement>(null);
  const playerRef = useRef<HTMLVideoElement>(null);
  useMediaHandoff(playerRef);
  const lyrics = useLyricsStore((s) => source ?? s.lyrics);
  const [duration, setDuration] = useState<number | null>(null);
  useEffect(() => {
    const element = track.current;
    if (!element || !lyrics) return;
    const vtt = buildWebVtt(previewTimeline(lyrics, duration));
    const url = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
    element.src = url;
    if (element.track) element.track.mode = "showing";
    return () => {
      element.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [lyrics, duration]);
  return (
    <video
      ref={playerRef}
      src={`/api/files/${fileId}/file`}
      controls
      className="w-full h-full"
      onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
    >
      <track
        ref={track}
        kind="subtitles"
        srcLang="ja"
        label="Lyrics Preview"
        default
      />
    </video>
  );
}
