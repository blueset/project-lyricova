import { useState } from "react";
import { Button } from "@lyricova/components/components/ui/button";
import { useLineReview } from "./LineEditReview";
import { useLyricsStore } from "./state/editorState";
import { planRepair } from "./normalizeLyrics";
import type { Format } from "./state/sliceTypes";

export function LyricsProblems({
  jump,
  duration,
  format,
}: {
  jump: (format: Format, line: number) => void;
  duration: number;
  format: Format;
}) {
  const issues = useLyricsStore((s) => s.issues);
  const raw = useLyricsStore((s) => s[format]);
  const [attachments, setAttachments] = useState("");
  const { preview, dialog } = useLineReview();
  const limit = duration > 0 ? Math.round(duration * 1000) : null;
  const hasOffset = /^\[offset:/im.test(raw);
  if (!issues.length && !hasOffset) return null;
  return (
    <>
      <details className="text-sm">
        <summary className="cursor-pointer">
          Problems ({issues.length}){hasOffset ? " · File offset" : ""}
        </summary>
        <div className="max-h-56 overflow-auto space-y-2 py-2">
          {hasOffset && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                preview(
                  "offset normalization",
                  (text) => planRepair(text, { kind: "offset" }, limit),
                  format,
                )
              }
            >
              Normalize offset
            </Button>
          )}
          {issues.some((i) => i.rule === "duplicate-start") && (
            <label className="block">
              Move these attachment line numbers with the selected lyric:{" "}
              <input
                className="border p-1"
                placeholder="e.g. 4,5"
                value={attachments}
                onChange={(e) => setAttachments(e.target.value)}
              />
            </label>
          )}
          {issues.map((issue, i) => (
            <div key={i}>
              <button
                className="underline text-left"
                onClick={() => jump(issue.format, issue.line ?? 1)}
              >
                {issue.severity} · {issue.format.toUpperCase()} {issue.line} ·{" "}
                {issue.message}
              </button>{" "}
              {issue.rule === "expand" && (
                <Button
                  size="sm"
                  onClick={() =>
                    preview(
                      "repeated starts",
                      (text) => planRepair(text, { kind: "expand" }, limit),
                      issue.format,
                    )
                  }
                >
                  Expand starts
                </Button>
              )}
              {issue.rule === "duplicate-start" && issue.line && (
                <Button
                  size="sm"
                  onClick={() =>
                    preview(
                      "1 ms adjustment",
                      (text) =>
                        planRepair(
                          text,
                          {
                            kind: "nudge",
                            baseLine: issue.line!,
                            attachmentLines: attachments.trim()
                              ? attachments.split(",").map(Number)
                              : [],
                          },
                          limit,
                        ),
                      issue.format,
                    )
                  }
                >
                  Review +1 ms
                </Button>
              )}
            </div>
          ))}
        </div>
      </details>
      {dialog}
    </>
  );
}
