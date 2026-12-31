import { z } from "zod";
import type { LyricsLineJSON } from "lyrics-kit/core";
import type {
  Format,
  Stamp,
  SavedLyrics,
  TimingPatch,
  TimingRow,
} from "./sliceTypes";
import { toMs } from "../lyricTime";
export const LYRICS_DRAFT_VERSION = 2;
export const LYRICS_DRAFT_AUTOSAVE_DELAY = 1000;

const LYRICS_DRAFT_KEY_PREFIX = "lyricova.jukebox.lyricsDraft";

export interface LyricsDraftContent {
  lrc: string;
  lrcx: string;
  pendingTranslations?: Record<string, string>;
  pendingTiming?: TimingPatch[];
  timingOrder?: TimingRow[];
  removals?: Format[];
  saved?: SavedLyrics;
  stamp?: Stamp;
}

export interface LyricsDraftRecord extends LyricsDraftContent {
  version: typeof LYRICS_DRAFT_VERSION;
  fileId: number;
  baseLrc: string;
  baseLrcx: string;
  updatedAt: string;
}

export function lyricsDraftKey(fileId: number): string {
  return `${LYRICS_DRAFT_KEY_PREFIX}.v${LYRICS_DRAFT_VERSION}.${fileId}`;
}

const index = z.int().nonnegative();
const draftSchema = z.object({
  version: z.literal(LYRICS_DRAFT_VERSION),
  fileId: z.int(),
  lrc: z.string(),
  lrcx: z.string(),
  baseLrc: z.string(),
  baseLrcx: z.string(),
  updatedAt: z.string().refine((s) => Number.isFinite(Date.parse(s))),
  pendingTranslations: z.record(z.string(), z.string()).optional(),
  timingOrder: z
    .array(z.object({ startMs: z.int().nullable(), content: z.string() }))
    .optional(),
  pendingTiming: z
    .array(
      z.union([
        z.object({
          seq: index,
          row: index,
          column: index,
          tap: index,
          fileMs: z.int().nullable(),
        }),
        z.object({
          seq: index,
          row: index,
          restore: z.object({
            startMs: z.int().nullable(),
            values: z.array(z.array(z.number())).optional(),
            tt: z
              .object({
                type: z.literal("time_tag"),
                tags: z.array(z.object({ index, timeTag: z.number() })),
                duration: z.number().optional(),
              })
              .optional(),
          }),
        }),
      ]),
    )
    .optional(),
  removals: z.array(z.enum(["lrc", "lrcx"])).optional(),
  saved: z
    .object({ lrc: z.string().nullable(), lrcx: z.string().nullable() })
    .optional(),
  stamp: z
    .object({ fileId: z.int(), session: index, revision: index })
    .optional(),
});

// The parser may sort timed lines, but untimed occurrences keep their source order.
export function restoreTimingOrder(
  lines: LyricsLineJSON[],
  order: TimingRow[],
) {
  const mismatch = new Error(
    "Timing draft does not match the checkpoint rows.",
  );
  if (order.length !== lines.length) throw mismatch;
  const timed = new Map<number, LyricsLineJSON>();
  const untimed: LyricsLineJSON[] = [];
  for (const line of lines) {
    if (!Number.isFinite(line.position)) {
      untimed.push(line);
      continue;
    }
    const ms = toMs(line.position);
    if (timed.has(ms)) throw mismatch;
    timed.set(ms, line);
  }
  let next = 0;
  return order.map(({ startMs, content }) => {
    const line = startMs === null ? untimed[next++] : timed.get(startMs);
    if (!line || line.content !== content) throw mismatch;
    if (startMs !== null) timed.delete(startMs);
    return line;
  });
}

export function isLyricsDraftRecord(
  value: unknown,
  fileId: number,
): value is LyricsDraftRecord {
  const result = draftSchema.safeParse(value);
  return result.success && result.data.fileId === fileId;
}

export function isLyricsContentEqual(
  left: LyricsDraftContent,
  right: LyricsDraftContent,
): boolean {
  return (
    left.lrc === right.lrc &&
    left.lrcx === right.lrcx &&
    !Object.keys(left.pendingTranslations ?? {}).length &&
    !left.pendingTiming?.length &&
    !left.removals?.length
  );
}

export function isLyricsDraftStale(
  draft: LyricsDraftRecord,
  currentBase: LyricsDraftContent,
): boolean {
  return (
    draft.baseLrc !== currentBase.lrc || draft.baseLrcx !== currentBase.lrcx
  );
}

export function loadLyricsDraft(
  storage: Storage,
  fileId: number,
): LyricsDraftRecord | null {
  for (const key of [
    lyricsDraftKey(fileId),
    `${LYRICS_DRAFT_KEY_PREFIX}.v1.${fileId}`,
  ]) {
    const serialized = storage.getItem(key);
    if (serialized === null) continue;
    try {
      const value: unknown = JSON.parse(serialized);
      if (
        key !== lyricsDraftKey(fileId) &&
        typeof value === "object" &&
        value &&
        "version" in value &&
        value.version === 1
      ) {
        value.version = LYRICS_DRAFT_VERSION;
      }
      if (isLyricsDraftRecord(value, fileId)) return value;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    storage.removeItem(key);
  }
  return null;
}

export function persistLyricsDraft(
  storage: Storage,
  fileId: number,
  content: LyricsDraftContent,
  base: LyricsDraftContent,
  updatedAt = new Date(),
): LyricsDraftRecord | null {
  const key = lyricsDraftKey(fileId);
  if (isLyricsContentEqual(content, base)) {
    removeLyricsDraft(storage, fileId);
    return null;
  }

  const draft: LyricsDraftRecord = {
    ...content,
    version: LYRICS_DRAFT_VERSION,
    fileId,
    baseLrc: base.lrc,
    baseLrcx: base.lrcx,
    updatedAt: updatedAt.toISOString(),
  };
  storage.setItem(key, JSON.stringify(draft));
  storage.removeItem(`${LYRICS_DRAFT_KEY_PREFIX}.v1.${fileId}`);
  return draft;
}

export function removeLyricsDraft(storage: Storage, fileId: number): void {
  storage.removeItem(lyricsDraftKey(fileId));
  storage.removeItem(`${LYRICS_DRAFT_KEY_PREFIX}.v1.${fileId}`);
}
