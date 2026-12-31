import type { LyricsLineJSON, ToLegacyStringOptions } from "./lyricsLine.js";
import type { LyricsMetadataJSON } from "./lyricsMetadata.js";

export interface LyricsJSON {
  lines: LyricsLineJSON[];
  idTags: { [key: string]: string };
  metadata: LyricsMetadataJSON;
}

import {
  id3TagRegex,
  inlineTranslationRegex,
  leadingTimeTagsRegex,
  resolveTimeTag,
  lyricsLineAttachmentRegex,
  base60TimeRegex,
} from "../utils/regexPattern.js";
import { LyricsLine } from "./lyricsLine.js";
import { LyricsMetadata, ATTACHMENT_TAGS } from "./lyricsMetadata.js";
import _ from "lodash";
import { OFFSET, LENGTH, ARTIST, TITLE } from "./idTagKey.js";
import { TAGS, TIME_TAG, TRANSLATION } from "./lyricsLineAttachment.js";
import {
  isCaseInsensitiveSimilar,
  similarity,
  similarityIn,
} from "./stringExtensions.js";

export type SourceRow = {
  line: number;
  span: [number, number];
  startsMs: number[];
  kind: "header" | "text" | "attachment" | "blank";
  tag?: string;
  body: string;
};

/** One row per physical line, with half-open UTF-16 spans excluding line endings. */
export function scanLrcx(source: string): SourceRow[] {
  const rows: SourceRow[] = [];
  const parts = source.split(/(\r\n?|\n)/);
  let start = 0;
  for (let i = 0; i < parts.length; i += 2) {
    const raw = parts[i];
    const end = start + raw.length;
    const span: [number, number] = [start, end];
    const line = rows.length + 1;
    start = end + (parts[i + 1]?.length ?? 0);

    const prefix = raw.match(leadingTimeTagsRegex)?.[0] ?? "";
    if (!prefix) {
      const [header] = raw.matchAll(id3TagRegex);
      if (header) {
        rows.push({
          line,
          span,
          startsMs: [],
          kind: "header",
          tag: header[1],
          body: header[2],
        });
        continue;
      }
    }
    const startsMs = resolveTimeTag(prefix).map((s) => Math.round(s * 1000));
    const body = raw.slice(prefix.length);
    const attachment = body.match(lyricsLineAttachmentRegex);
    if (attachment) {
      rows.push({
        line,
        span,
        startsMs,
        kind: "attachment",
        tag: attachment[1],
        body: body.slice(attachment[0].length),
      });
    } else {
      rows.push({ line, span, startsMs, kind: raw ? "text" : "blank", body });
    }
  }
  return rows;
}

type CustomSyntaxConfig = {
  idTag?: (key: string, value: string) => string;
  line?: (line: LyricsLine) => string;
};

const mergeTimetagThreshold = 0.1;

export interface ToPlainLRCOptions {
  lineOptions?: ToLegacyStringOptions;
}

export class Lyrics {
  public lines: LyricsLine[] = [];
  public idTags: { [key: string]: string } = {};
  public metadata: LyricsMetadata = new LyricsMetadata();

  /**
   * Construct Lyrics object from LRCX syntax.
   * @param description Content in LRCX syntax.
   */
  constructor(description?: string) {
    if (description === undefined) return;
    const rows = scanLrcx(description);
    const byStart = new Map<number, LyricsLine>();
    const tags = new Set<string>();
    let lastUntimed: LyricsLine | undefined;
    let hasUntimedLine = false;
    let shouldSort = true;
    for (const { kind, tag, startsMs, body } of rows) {
      if (kind === "header" && tag !== undefined) {
        const value = body.trim();
        if (value) this.idTags[tag.trim()] = value;
      } else if (kind === "attachment" && startsMs.length) {
        // Timed attachments can precede their owners.
        continue;
      } else if (!startsMs.length) {
        hasUntimedLine = true;
        if (tag !== undefined) {
          if (!lastUntimed) {
            lastUntimed = new LyricsLine("", NaN);
            this.lines.push(lastUntimed);
          }
          lastUntimed.attachments.setTag(tag, body);
          tags.add(tag);
        } else {
          lastUntimed = new LyricsLine(body, NaN);
          this.lines.push(lastUntimed);
        }
      } else {
        // Do not sort if an untimed line is found before a timed line.
        shouldSort = !hasUntimedLine;
        lastUntimed = undefined;
        const translation = body.match(inlineTranslationRegex);
        const content = body.slice(0, translation?.index);
        for (const ms of startsMs) {
          const line = new LyricsLine(content, ms / 1000);
          line.lyrics = this;
          if (translation?.[1]) line.attachments.setTranslation(translation[1]);
          this.lines.push(line);
          if (!byStart.has(ms)) byStart.set(ms, line);
        }
      }
    }

    if (shouldSort) this.lines.sort((a, b) => a.position - b.position);
    for (const { kind, startsMs, tag, body } of rows) {
      if (kind !== "attachment" || tag === undefined || !startsMs.length)
        continue;
      // Absolute taps have no unambiguous owner across starts. Keep them in scanLrcx for review.
      if (tag === TAGS && startsMs.some((ms) => ms !== startsMs[0])) continue;
      for (const ms of startsMs) {
        byStart.get(ms)?.attachments.setTag(tag, body);
      }
      tags.add(tag);
    }

    this.metadata.data[ATTACHMENT_TAGS] = tags;

    if (this.lines.length === 0) {
      throw new Error(
        `No valid line is found in this lyric file: ${description}`,
      );
    }
  }

  /** Build LRCX string. */
  public toString(): string {
    const components = Object.entries(this.idTags).map(
      (v) => `[${v[0]}:${v[1]}]`,
    );
    components.push(...this.lines.map((v) => v.toString()));
    return components.join("\n");
  }

  /** Build LRCX string in legacy syntax. */
  public legacyToString(): string {
    const components = Object.entries(this.idTags).map(
      (v) => `[${v[0]}:${v[1]}]`,
    );
    components.push(...this.lines.map((v) => v.toLegacyString()));
    return components.join("\n");
  }

  private static customSyntaxConfig: CustomSyntaxConfig = {
    idTag: (key, val) => `[${key}:${val}]`,
    line: (line) => line.toString(),
  };

  public toCustomSyntax(config: CustomSyntaxConfig): string {
    const { idTag, line } = _.defaults(
      config,
      Lyrics.customSyntaxConfig,
    ) as Required<CustomSyntaxConfig>;
    const components = Object.entries(this.idTags).map((v) =>
      idTag(v[0], v[1]),
    );
    components.push(...this.lines.map(line));
    return components.join("\n");
  }

  /**
   * Convert to plain LRC text without inline time tag and ruby support.
   * Translations are added with separators.
   */
  public toPlainLRC(options: ToPlainLRCOptions = { lineOptions: {} }): string {
    return this.toCustomSyntax({
      line: (line) => line.toLegacyString(options.lineOptions),
    });
  }

  /** Offset of the lyrics (in milliseconds) */
  get offset(): number {
    return this.idTags[OFFSET] ? parseInt(this.idTags[OFFSET]) : 0;
  }

  set offset(val: number) {
    this.idTags[OFFSET] = `${val}`;
  }

  /** Offset of the lyrics (in seconds) */
  get timeDelay(): number {
    return this.offset / 1000;
  }

  set timeDelay(val: number) {
    this.offset = Math.round(val * 1000);
  }

  /** Length of the lyrics file (in seconds) */
  get length(): number | undefined {
    const len = this.idTags[LENGTH];
    if (len === undefined) {
      return undefined;
    }
    const match = len.match(base60TimeRegex);
    if (match === null) {
      console.error(`"${len}" (${typeof len}) is an invalid length.`);
      return undefined;
    }
    const min = parseFloat(match[1]) || 0,
      sec = parseFloat(match[2]) || 0;
    return min * 60 + sec;
  }

  set length(number: number | undefined) {
    if (number === undefined) {
      delete this.idTags[LENGTH];
    } else {
      // 0-2 digits maximum
      // trim trailing 0 and .00 at the end.
      // This is safe as int would produce "10.00"
      const lengthStr = number.toFixed(2).replace(/\.?0+$/g, "");
      this.idTags[LENGTH] = lengthStr;
    }
  }

  /**
   * Disable all lines of lyrics that satisfy a certain condition.
   *
   * Note: this would not re-enable lines that doesn't match the condition.
   * @param predicate Condition to check against
   */
  public filtrate(predicate: (line: LyricsLine) => boolean) {
    for (const index in this.lines) {
      if (!predicate(this.lines[index])) {
        this.lines[index].enabled = false;
      }
    }
  }

  /* Sources/LyricsService/Lyrics+Quality.swift */

  private translationFactor = 0.1;
  private wordTimeTagFactor = 0.1;
  private matchedArtistFactor = 1.3;
  private matchedTitleFactor = 1.5;
  private noArtistFactor = 0.7;
  private noTitleFactor = 0.7;
  private noDurationFactor = 0.7;

  public get quality(): number {
    if (_.isNumber(this.metadata.quality)) {
      return this.metadata.quality;
    }
    let quality = this.artistQuality + this.titleQuality + this.durationQuality;
    if (this.metadata.hasTranslation) {
      quality += this.translationFactor;
    }
    if (this.metadata.attachmentTags.has(TIME_TAG)) {
      quality += this.wordTimeTagFactor;
    }
    this.metadata.quality = quality;
    return quality;
  }

  public isMatched(): boolean {
    const artist = this.idTags[ARTIST],
      title = this.idTags[TITLE];
    if (artist === undefined || title === undefined) {
      return false;
    }
    const searchTerm = this.metadata.request?.searchTerm;
    if (searchTerm === undefined) {
      return false;
    }
    if (searchTerm.state === "info") {
      return (
        isCaseInsensitiveSimilar(title, searchTerm.title) &&
        isCaseInsensitiveSimilar(artist, searchTerm.artist)
      );
    }
    if (searchTerm.state === "keyword") {
      return (
        isCaseInsensitiveSimilar(title, searchTerm.keyword) &&
        isCaseInsensitiveSimilar(artist, searchTerm.keyword)
      );
    }
    return false;
  }

  private get artistQuality(): number {
    const artist = this.idTags[ARTIST];
    if (artist === undefined) {
      return this.noArtistFactor;
    }
    const searchTerm = this.metadata.request?.searchTerm;
    if (!searchTerm) return this.noArtistFactor;
    if (searchTerm.state === "info") {
      if (artist === searchTerm.artist) {
        return this.matchedArtistFactor;
      }
      return similarity(artist, searchTerm.artist);
    }
    if (searchTerm.state === "keyword") {
      if (searchTerm.keyword.indexOf(artist) >= 0) {
        return this.matchedArtistFactor;
      }
      return similarityIn(artist, searchTerm.keyword);
    }
    return this.noArtistFactor;
  }

  private get titleQuality(): number {
    const title = this.idTags[TITLE];
    if (title === undefined) {
      return this.noTitleFactor;
    }
    const searchTerm = this.metadata.request?.searchTerm;
    if (!searchTerm) return this.noTitleFactor;
    if (searchTerm.state === "info") {
      if (title === searchTerm.title) {
        return this.matchedTitleFactor;
      }
      return similarity(title, searchTerm.title);
    }
    if (searchTerm.state === "keyword") {
      if (searchTerm.keyword.indexOf(title) >= 0) {
        return this.matchedTitleFactor;
      }
      return similarityIn(title, searchTerm.keyword);
    }
    return this.noTitleFactor;
  }

  private get durationQuality(): number {
    const duration = this.length,
      searchDuration = this.metadata.request?.duration;
    if (searchDuration === undefined) {
      return this.noDurationFactor;
    }
    const absDt = Math.abs(searchDuration - (duration ?? NaN));
    if (absDt <= 1) return 1;
    if (1 < absDt && absDt <= 4) return 0.9;
    if (4 < absDt && absDt <= 10) return 0.8;
    return 0.7;
  }

  public merge(other: Lyrics, languageCode?: string): void {
    let index = 0,
      otherIndex = 0;
    while (index < this.lines.length && otherIndex < other.lines.length) {
      if (isNaN(this.lines[index].position)) {
        index++;
        continue;
      } else if (isNaN(other.lines[otherIndex].position)) {
        otherIndex++;
        continue;
      } else if (
        Math.abs(
          this.lines[index].position - other.lines[otherIndex].position,
        ) < mergeTimetagThreshold
      ) {
        const transStr = other.lines[otherIndex].content;
        if (transStr !== "") {
          this.lines[index].attachments.setTranslation(transStr, languageCode);
        }
        index++;
        otherIndex++;
      } else if (
        this.lines[index].position > other.lines[otherIndex].position
      ) {
        otherIndex++;
      } else {
        index++;
      }
    }
    this.metadata.attachmentTags.add(TRANSLATION);
  }

  public mergeByProximity(other: Lyrics, languageCode?: string): void {
    const lines = this.lines.filter((l) => !isNaN(l.position));
    const otherLines = other.lines.filter(
      (l) => !isNaN(l.position) && l.content,
    );

    if (lines.length === 0 || otherLines.length === 0) return;

    for (const otherLine of otherLines) {
      if (!otherLine.content) continue;
      const closestLine = lines.reduce((prev, curr) => {
        const prevDiff = Math.abs(prev.position - otherLine.position);
        const currDiff = Math.abs(curr.position - otherLine.position);
        return currDiff < prevDiff ? curr : prev;
      });

      if (otherLine.content !== "") {
        closestLine.attachments.setTranslation(otherLine.content, languageCode);
      }
    }
    this.metadata.attachmentTags.add(TRANSLATION);
  }

  /** Merge without matching timetag */
  public forceMerge(other: Lyrics, languageCode?: string): void {
    if (this.lines.length !== other.lines.length) return;
    for (let i = 0; i < this.lines.length; i++) {
      const otherStr = other.lines[i].content;
      if (otherStr !== "") {
        this.lines[i].attachments.setTranslation(otherStr, languageCode);
      }
    }
    this.metadata.attachmentTags.add(TRANSLATION);
  }

  public get translationLanguages(): (string | undefined)[] {
    const result = [
      ...new Set(
        this.lines.flatMap((v) => Object.keys(v.attachments.translations)),
      ),
    ];
    result.sort();
    return result;
  }

  public toJSON(): LyricsJSON {
    return {
      lines: this.lines.map((line) => line.toJSON()),
      idTags: { ...this.idTags },
      metadata: this.metadata.toJSON(),
    };
  }

  public static fromJSON(json: LyricsJSON): Lyrics {
    const lyrics = new Lyrics();
    lyrics.lines = json.lines.map((line) => {
      const lyricsLine = LyricsLine.fromJSON(line);
      lyricsLine.lyrics = lyrics;
      return lyricsLine;
    });
    lyrics.idTags = { ...json.idTags };
    lyrics.metadata = LyricsMetadata.fromJSON(json.metadata);
    return lyrics;
  }
}
