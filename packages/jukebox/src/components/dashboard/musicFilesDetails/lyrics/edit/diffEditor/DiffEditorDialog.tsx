import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@lyricova/components/components/ui/dialog";
import { Button } from "@lyricova/components/components/ui/button";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import DiffEditorTextarea from "./DiffEditorBox";
import { useLyricsStore } from "../../state/editorState";
import RecoveryDraftDiff from "../../RecoveryDraftDiff";
import { inspectSource } from "../../diagnostics";

export default function DiffEditorDialog({
  isOpen,
  toggleOpen,
}: {
  isOpen: boolean;
  toggleOpen: (open: boolean) => void;
}) {
  const [original, setOriginal] = useState("");
  const [source, setSource] = useState("");
  const [edited, setEdited] = useState("");
  useEffect(() => {
    if (!isOpen) return;
    const raw = useLyricsStore.getState().lrcx;
    setOriginal(raw);
    setSource(raw);
    setEdited(raw);
  }, [isOpen]);
  function apply() {
    const state = useLyricsStore.getState();
    if (original !== state.lrcx) {
      toast.error("Lyrics changed. Open the comparison again.");
      return;
    }
    const error = inspectSource(
      edited,
      "lrcx",
      state.stamp.revision,
    ).issues.find((i) => i.severity === "error");
    if (error) {
      toast.error(error.message);
      return;
    }
    state.commitSource("source comparison", "lrcx", edited);
    toggleOpen(false);
  }
  return (
    <Dialog open={isOpen} onOpenChange={toggleOpen}>
      <DialogContent className="sm:max-w-5xl max-h-[90dvh] overflow-auto">
        <DialogTitle>Diff editor</DialogTitle>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <DiffEditorTextarea
            title="Compare with"
            value={source}
            onChange={setSource}
          />
          <DiffEditorTextarea
            title="Edited"
            value={edited}
            onChange={setEdited}
          />
        </div>
        <RecoveryDraftDiff
          title="Source"
          savedValue={source}
          draftValue={edited}
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => toggleOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(edited);
                toast.success("Copied!");
              } catch (e) {
                toast.error(`Could not copy: ${e}`);
              }
            }}
          >
            Copy edited
          </Button>
          <Button disabled={edited === original} onClick={apply}>
            Replace LRCX
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
