import { Button } from "@lyricova/components/components/ui/button";
import { Input } from "@lyricova/components/components/ui/input";
import { Label } from "@lyricova/components/components/ui/label";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@lyricova/components/components/ui/popover";
import { cn } from "@lyricova/components/utils";
import { Check, Trash2 } from "lucide-react";
import { useId, useState, type SubmitEvent } from "react";
import { useLyricsStore } from "../state/editorState";
import type { FuriganaGroup } from "../state/sliceTypes";
import { codeToFuriganaGroups, furiganaGroupsToCode } from "./furiganaCode";
import { useFuriganaLine } from "./useFuriganaLine";
import {
  groupsIn,
  readingChoices,
  type FuriganaLine,
  type ReadingChoice,
} from "./wordReadings";

/** What to choose furigana for, and what to show the choices next to. */
export interface PickerTarget {
  lineIndex: number;
  range: [start: number, end: number];
  /** Something in the button that opened this, or the selected text. */
  anchor: Element | Range;
}

/** The furigana in a range as text to edit: あした, or あお,ぞら for each kanji. */
function furiganaToEdit(line: FuriganaLine, range: [number, number]): string {
  const groups = groupsIn(line, range) ?? [];
  const isPlain = ([text, furigana]: [string, string]) => text === furigana;
  if (groups.every(isPlain)) return "";
  if (groups.length === 1) return groups[0][1];
  return furiganaGroupsToCode(
    groups.map((group) => (isPlain(group) ? group[0] : group)),
  ).furiganaText;
}

function origin({ songs, isFromRomaji }: ReadingChoice): string {
  const count = songs && `${songs} ${songs === 1 ? "song" : "songs"}`;
  return [isFromRomaji && "VocaDB", count].filter(Boolean).join(" · ");
}

interface Props {
  target: PickerTarget;
  onClose: () => void;
}

/** Offers readings for a word, or takes one that is typed. */
export function ReadingPicker({
  target: { lineIndex, range, anchor },
  onClose,
}: Props) {
  const line = useFuriganaLine(lineIndex);
  const replaceFurigana = useLyricsStore(
    (state) => state.furigana.replaceFurigana,
  );
  const [current] = useState(() => (line ? furiganaToEdit(line, range) : ""));
  const [typed, setTyped] = useState(current);
  const inputId = useId();
  if (!line) return null;

  const text = line.content.slice(...range);
  const opener = anchor instanceof Element ? anchor.closest("button") : null;

  function replaceWith(groups: FuriganaGroup[]) {
    replaceFurigana(lineIndex, range, groups);
    onClose();
    opener?.focus();
  }
  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (!typed) return;
    const isPerCharacter = text.length > 1 && /[,;]/.test(typed);
    replaceWith(
      isPerCharacter ? codeToFuriganaGroups(text, typed) : [[text, typed]],
    );
  }

  return (
    <Popover open onOpenChange={onClose}>
      <PopoverAnchor virtualRef={{ current: anchor }} />
      <PopoverContent
        aria-label={`Furigana for ${text}`}
        align="start"
        className="space-y-1 p-2 w-60"
        // Taking the focus would clear the selection.
        onOpenAutoFocus={(event) => !opener && event.preventDefault()}
        onEscapeKeyDown={() => opener?.focus()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <Label
          htmlFor={inputId}
          lang="ja"
          className="px-2 text-muted-foreground text-xs"
        >
          {text}
        </Label>
        <ul>
          {readingChoices(line, range).map((choice) => (
            <li key={choice.reading}>
              <Button
                variant="ghost"
                className="justify-start px-2 w-full"
                aria-current={choice.isCurrent}
                onClick={() =>
                  replaceWith(choice.segments as [string, string][])
                }
              >
                <Check className={cn(!choice.isCurrent && "invisible")} />
                <span lang="ja" className="text-base">
                  {choice.reading}
                </span>
                <span className="ml-auto text-muted-foreground text-xs">
                  {origin(choice)}
                </span>
              </Button>
            </li>
          ))}
        </ul>
        <form onSubmit={handleSubmit} className="flex items-center">
          <Input
            id={inputId}
            lang="ja"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            className="h-8"
          />
          <Button
            type="submit"
            variant="ghost"
            size="icon-sm"
            disabled={!typed}
            aria-label="Confirm furigana"
          >
            <Check />
          </Button>
          {current && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => replaceWith([])}
              aria-label="Remove furigana"
            >
              <Trash2 />
            </Button>
          )}
        </form>
      </PopoverContent>
    </Popover>
  );
}
