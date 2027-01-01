import { Button } from "@lyricova/components/components/ui/button";
import { Textarea } from "@lyricova/components/components/ui/textarea";
import { ButtonGroup } from "@lyricova/components/components/ui/button-group";
import type { ChangeEvent } from "react";
import { useCallback } from "react";
import { useNamedState } from "../../../../../hooks/useNamedState";
import VocaDBLyricsDialog from "./VocaDBLyricsDialog";
import VocaloidLyricsWikiDialog from "./VocaloidLyricsWikiDialog";
import DiffEditorDialog from "./diffEditor/DiffEditorDialog";
import { useShallow } from "zustand/shallow";
import { useLyricsStore } from "../state/editorState";

import { useLineReview } from "../LineEditReview";
import { editLines } from "../lineEdits";

interface Props {
  songId?: number;
  title?: string;
}

export default function EditLyrics({ songId, title }: Props) {
  const { lyrics, setLyrics } = useLyricsStore(
    useShallow((s) => ({
      lyrics: s.lrcx,
      setLyrics: s.setLrcx,
    })),
  );

  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setLyrics(event.target.value);
    },
    [setLyrics],
  );

  const { preview, dialog } = useLineReview();
  const unsafe = useLyricsStore((s) =>
    s.issues.some((i) => i.severity === "error"),
  );

  const [showVocaDBDialog, toggleVocaDBDialog] = useNamedState(
    false,
    "showVocaDBDialog",
  );
  const [showVocaloidWikiDialog, toggleVocaloidWikiDialog] = useNamedState(
    false,
    "showVocaloidWikiDialog",
  );
  const [showDiffDialog, toggleDiffDialog] = useNamedState(
    false,
    "showDiffDialog",
  );

  return (
    <>
      <div className="flex flex-col gap-2 h-full">
        <div className="flex md:flex-row flex-col gap-4">
          <div>
            <span className="block mb-2 text-muted-foreground text-xs uppercase tracking-wider">
              Load plain text
            </span>
            <ButtonGroup className="mb-2">
              <Button
                variant="outline"
                disabled={songId == null}
                onClick={() => toggleVocaDBDialog(true)}
                type="button"
              >
                Load lyrics from VocaDB
              </Button>
              <Button
                variant="outline"
                onClick={() => toggleVocaloidWikiDialog(true)}
                type="button"
              >
                Search Vocaloid Lyrics Wiki
              </Button>
            </ButtonGroup>
          </div>
          <div>
            <span className="block mb-2 text-muted-foreground text-xs uppercase tracking-wider">
              Common operations
            </span>
            <ButtonGroup className="mb-2">
              <Button
                variant="outline"
                disabled={unsafe}
                onClick={() =>
                  preview("trim", (text) => editLines(text, { kind: "trim" }))
                }
                type="button"
              >
                Trim spaces
              </Button>
              <Button
                variant="outline"
                disabled={unsafe}
                onClick={() =>
                  preview("translation extraction", (text) =>
                    editLines(text, { kind: "extract" }),
                  )
                }
                type="button"
              >
                Smart translation extraction
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  useLyricsStore.getState().commitSource("clear", "lrcx", "")
                }
                type="button"
              >
                Clear
              </Button>
              <Button
                variant="outline"
                onClick={() => toggleDiffDialog(true)}
                type="button"
              >
                Diff editor
              </Button>
            </ButtonGroup>
          </div>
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
      <VocaDBLyricsDialog
        isOpen={showVocaDBDialog}
        toggleOpen={toggleVocaDBDialog}
        songId={songId}
      />
      {showVocaloidWikiDialog && (
        <VocaloidLyricsWikiDialog
          isOpen={showVocaloidWikiDialog}
          toggleOpen={toggleVocaloidWikiDialog}
          keyword={title}
        />
      )}
      <DiffEditorDialog isOpen={showDiffDialog} toggleOpen={toggleDiffDialog} />
      {dialog}
    </>
  );
}
