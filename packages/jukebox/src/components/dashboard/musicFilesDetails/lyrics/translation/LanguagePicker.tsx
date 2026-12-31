import { Input } from "@lyricova/components/components/ui/input";
import { Button } from "@lyricova/components/components/ui/button";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@lyricova/components/components/ui/toggle-group";
import { PlusIcon, X } from "lucide-react";
import { useCallback, useState } from "react";
import { useLyricsStore } from "../state/editorState";
import { useShallow } from "zustand/shallow";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
} from "@lyricova/components/components/ui/dialog";
import { languageToTag } from "../state/translationSlice";
import { toast } from "sonner";
import type { Stamp } from "../state/sliceTypes";

export default function LanguagePicker() {
  const {
    languages,
    selectedLanguage,
    selectedLanguageIndex,
    setSelectedLanguage,
    renameSelectedLanguage,
    removeLanguageByIndex,
  } = useLyricsStore(
    useShallow((state) => ({
      languages: state.translations.languages,
      selectedLanguage: state.translations.selectedLanguage,
      selectedLanguageIndex: state.translations.selectedLanguageIndex,
      setSelectedLanguage: state.translations.setSelectedLanguage,
      renameSelectedLanguage: state.translations.renameSelectedLanguage,
      removeLanguageByIndex: state.translations.removeLanguageByIndex,
    })),
  );

  const [rename, setRename] = useState<string | null>(null);
  const [merge, setMerge] = useState<{
    from: string;
    to: string;
    stamp: Stamp;
    rows: { left: string; right: string; value: string }[];
  } | null>(null);
  const apply = () => {
    if (rename === null) return;
    const from = selectedLanguage ?? "";
    const to = rename.trim();
    if (from !== to && languages.includes(to)) {
      useLyricsStore.getState().flushPendingEdits();
      const state = useLyricsStore.getState();
      if (Object.keys(state.pendingTranslations).length) {
        toast.error("Resolve pending translations before merging.");
        return;
      }
      const rows =
        state.lyrics?.lines.map(({ attachments }) => {
          const left = attachments[languageToTag(from)]?.text ?? "";
          const right = attachments[languageToTag(to)]?.text ?? "";
          return {
            left,
            right,
            value: left && right && left !== right ? "" : left || right,
          };
        }) ?? [];
      setMerge({ from, to, rows, stamp: state.stamp });
    } else renameSelectedLanguage(rename);
    setRename(null);
  };
  function commitMerge() {
    if (!merge) return;
    const state = useLyricsStore.getState();
    if (!state.isCurrent(merge.stamp)) {
      toast.error("Lyrics changed. Compare the translations again.");
      setMerge(null);
      return;
    }
    state.commitEdit("translation merge", (doc) => {
      merge.rows.forEach(({ value }, i) => {
        const a = doc.lines[i].attachments;
        delete a[languageToTag(merge.from)];
        if (value)
          a[languageToTag(merge.to)] = { type: "plain_text", text: value };
      });
    });
    state.parse();
    state.translations.setSelectedLanguage(merge.to);
    setMerge(null);
  }

  const handleLanguageSwitch = useCallback(
    (value: string) => {
      if (!value) return;
      setRename(null);
      const languages = useLyricsStore.getState().translations.languages;
      const languageToSelect = languages[parseInt(value)];
      setSelectedLanguage(languageToSelect);
    },
    [setSelectedLanguage],
  );

  const handleDeleteLanguage = useCallback(
    (idx: number) => (event: React.MouseEvent<HTMLElement>) => {
      event.stopPropagation();
      if (window.confirm("Remove this translation and its pending text?")) {
        setRename(null);
        removeLanguageByIndex(idx);
      }
    },
    [removeLanguageByIndex],
  );

  const handleAddLanguage = useCallback(() => {
    let n = languages.length;
    while (languages.includes(`lang-${n}`)) n++;
    setRename(null);
    setSelectedLanguage(`lang-${n}`);
  }, [languages, setSelectedLanguage]);

  return (
    <div className="flex flex-wrap items-center gap-4">
      {merge && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setMerge(null);
          }}
        >
          <DialogContent>
            <DialogTitle>
              Merge {merge.from || "Unknown"} into {merge.to || "Unknown"}
            </DialogTitle>
            <p>
              Resolve each conflict before replacing both translations with one.
            </p>
            <div className="max-h-72 overflow-auto space-y-3">
              {merge.rows.map(
                ({ left, right, value }, i) =>
                  (left || right) && (
                    <label key={i} className="block">
                      {i + 1}. {left || "—"} / {right || "—"}
                      <Input
                        aria-label={`Translation for line ${i + 1}`}
                        value={value}
                        onChange={(e) =>
                          setMerge({
                            ...merge,
                            rows: merge.rows.map((row, n) =>
                              i === n ? { ...row, value: e.target.value } : row,
                            ),
                          })
                        }
                      />
                    </label>
                  ),
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setMerge(null)}>
                Cancel
              </Button>
              <Button
                disabled={merge.rows.some(
                  (r) => (r.left || r.right) && !r.value.trim(),
                )}
                onClick={commitMerge}
              >
                Merge translations
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      <Input
        type="text"
        placeholder="Language"
        value={rename ?? selectedLanguage ?? ""}
        onChange={(e) => setRename(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") apply();
          if (e.key === "Escape") setRename(null);
        }}
        className="w-24"
      />
      {rename !== null && (
        <Button size="sm" onClick={apply}>
          Apply name
        </Button>
      )}
      <span>Translations:</span>
      <div className="flex flex-row">
        <ToggleGroup
          type="single"
          variant="outline"
          value={selectedLanguageIndex.toString()}
          onValueChange={handleLanguageSwitch}
        >
          {languages.map((v, idx) => (
            <div key={idx} className="group/toggle-group-item relative">
              <ToggleGroupItem
                value={idx.toString()}
                size="sm"
                className="flex items-center gap-2 pr-8 group-first/toggle-group-item:rounded-r-none group-last/toggle-group-item:rounded-r-md group-not-first/toggle-group-item:first:rounded-l-none"
              >
                #{idx} ({v || "Unknown"})
              </ToggleGroupItem>
              <Button
                variant="ghost"
                size="icon"
                onClick={handleDeleteLanguage(idx)}
                className="top-1 right-1 absolute hover:border border-border w-6 h-6"
              >
                <X />
              </Button>
            </div>
          ))}
        </ToggleGroup>
        <Button variant="ghost" size="icon" onClick={handleAddLanguage}>
          <PlusIcon />
        </Button>
      </div>
    </div>
  );
}
