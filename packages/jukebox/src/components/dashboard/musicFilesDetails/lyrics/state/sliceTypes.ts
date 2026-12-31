import type { FuriganaWord } from "@lyricova/components/gql/schema";
import type { LyricsJSON } from "lyrics-kit";
import type { WordTimeTagJSON } from "lyrics-kit/core";
import type { ComparedPart } from "../furigana/romajiMatching";
import type { Issue } from "../diagnostics";

export type Format = "lrc" | "lrcx";
export type Stamp = { fileId: number; session: number; revision: number };
export type RowId = string;
export type SavedLyrics = Record<Format, string | null>;
export type TimingRow = { startMs: number | null; content: string };
export type TimingPatch = {
  seq: number;
  row: number;
} & (
  | { column: number; tap: number; fileMs: number | null }
  | {
      restore: {
        startMs: number | null;
        values?: number[][];
        tt?: WordTimeTagJSON;
      };
    }
);

export interface MainSlice {
  issues: Issue[];
  stamp: Stamp;
  saved: SavedLyrics;
  pendingTranslations: Record<string, string>;
  pendingTiming: TimingPatch[];
  timingCheckpointOrder(): TimingRow[];
  removals: Format[];
  rowIds: RowId[];
  undoLabel?: string;
  openDocument(fileId: number, saved: SavedLyrics): void;
  isCurrent(stamp: Stamp): boolean;
  commitEdit(label: string, mutate: (draft: LyricsJSON) => void): void;
  commitSource(label: string, format: Format, text: string): void;
  undoEdit(): void;
  acceptProjection(): void;
  lrcx: string;
  lrc: string;
  parseError?: string;
  lyrics?: LyricsJSON;
  setLrcx: (lrcx: string) => void;
  setLrc: (lrc: string) => void;
  parse: () => void;
  generate: () => string;
  flushPendingEdits: () => void;
  debouncedParse: () => void;
  debouncedGenerate: () => void;
}

interface TaggingCurrentLineState {
  index: number;
  start: number;
  end: number;
}

export interface TaggingSlice {
  tagging: {
    cursor: number;
    currentLine: TaggingCurrentLineState;
    isInExtrapolateMode: boolean;
    extrapolateTags: (number | null)[];
    setTimestampAtCursor: (timestamp: number) => void;
    setExtrapolateTagsAtCursor: (value: number | null) => void;
    setCursor: (cursor: number) => void;
    setCurrentLine: (line: TaggingCurrentLineState) => void;
    setIsInExtrapolateMode: (isInExtrapolateMode: boolean) => void;
    applyExtrapolation: () => void;
    reset: () => void;
  };
}

export interface TranslationSlice {
  translations: {
    selectedLanguage?: string;
    selectedLanguageIndex: number;
    textareaValue: string;
    languages: (string | undefined)[];
    setSelectedLanguage: (language?: string) => void;
    setTextareaValue: (value: string, confirmed?: boolean) => void;
    renameSelectedLanguage: (newName: string) => void;
    removeLanguageByIndex: (index: number) => void;
    fixQuotes: () => void;
  };
}

/** Text with its furigana, or text that needs none. */
export type FuriganaGroup = string | [text: string, furigana: string];

export interface FuriganaSlice {
  furigana: {
    selectedLine?: number;
    autoApplyIdentical: boolean;
    romajiMatching: ComparedPart[][];
    vocaDbRomaji: string;
    /** The words in each line that get furigana, as the API finds them. */
    words: FuriganaWord[][];
    setSelectedLine: (line: number) => void;
    setAutoApplyIdentical: (value: boolean) => void;
    setVocaDbRomaji: (romaji: string) => void;
    setWords: (words: FuriganaWord[][]) => void;
    refreshRomajiMatching: () => void;
    setFurigana: (data: [string, string][][]) => void;
    applyIdenticalFurigana: (sourceIndex: number) => void;
    /** Give a part of a line this furigana, in place of all it has now. */
    replaceFurigana: (
      lineIndex: number,
      range: [start: number, end: number],
      groups: FuriganaGroup[],
    ) => void;
    applyPatternToAllLines: (base: string, furigana: string) => void;
  };
}

export interface RoleSlice {
  role: {
    selectedLines: RowId[];
    setSelectedLines: (lines: RowId[]) => void;
    setRoleByIndex: (index: number | number[], role: number) => void;
    setMinorByIndex: (index: number | number[], minor: boolean) => void;
    setRoleOfSelectedLines: (role: number) => void;
    setMinorOfSelectedLines: (minor: boolean) => void;
  };
}

export interface InlineTaggingCurrentLineState {
  indices: number[];
  start: number;
  end: number;
  borderIndex: number;
}

export interface InlineTaggingSlice {
  inlineTagging: {
    cursorPosition: [number, number];
    dotCursorPosition: [number, number, number];
    currentLine: InlineTaggingCurrentLineState;
    autoApplyIdentical: boolean;
    setCursorPosition: (position: [number, number]) => void;
    setDotCursorPosition: (position: [number, number, number]) => void;
    setCurrentLine: (line: InlineTaggingCurrentLineState) => void;
    moveCursorUp: () => void;
    moveCursorDown: () => void;
    moveCursorLeft: () => void;
    moveCursorRight: () => void;
    moveDotCursorUp: () => void;
    moveDotCursorDown: () => void;
    moveDotCursorLeft: () => void;
    moveDotCursorRight: () => void;
    setDot: () => void;
    setHoldDot: () => void;
    dropDot: () => void;
    setMark: (time: number) => void;
    recordEdge: (seconds: number, edge: "down" | "up") => void;
    clearTap: () => void;
    dropMark: (seek?: (time: number) => void, rate?: number) => void;
    populateDotsAndMarks: () => void;
    applyMarksToIdenticalLines: (index: number) => void;
    setDots: (dots: number[][]) => void;
    setAutoApplyIdentical: (value: boolean) => void;
  };
}

export interface LyricsState
  extends
    MainSlice,
    TaggingSlice,
    TranslationSlice,
    FuriganaSlice,
    RoleSlice,
    InlineTaggingSlice {}
