const timeTagRegex = /\[([-+]?\d+):(\d+(?:\.\d+)?)\]/g;
export const leadingTimeTagsRegex = new RegExp(`^(?:${timeTagRegex.source})+`);

/**
 * Resolve time tag
 * @param str time tag
 * @returns array of time intervals (in seconds)
 */
export function resolveTimeTag(str: string): number[] {
  const matches = str.matchAll(timeTagRegex);
  const results = [];
  for (const i of matches) {
    const min = parseFloat(i[1]),
      sec = parseFloat(i[2]);
    results.push(min * 60 + sec);
  }
  return results;
}

/**
 * Build a time tag from a timestamp.
 * @param position Number of seconds.
 * @returns time tag without bracket, or `null` if `position` is NaN.
 * @example
 * buildTimeTag(1.25); // returns "00:01.250"
 * buildTimeTag(121.9423); // returns "02:01.942"
 * buildTimeTag(NaN); // returns null
 */
export function buildTimeTag(position: number): string | null {
  if (isNaN(position)) return null;
  const ms = Math.round(position * 1000);
  const min = Math.floor(ms / 60000);
  const remainder = ms - min * 60000;
  const sec = Math.floor(remainder / 1000);
  return `${min.toString().padStart(2, "0")}:${sec.toString().padStart(2, "0")}.${(remainder % 1000).toString().padStart(3, "0")}`;
}

export const id3TagRegex = /^(?!\[[+-]?\d+:\d+(?:\.\d+)?\])\[(.+?):(.+)\]$/gm;

export const inlineTranslationRegex = /【([^【】]*)】$/;

export const base60TimeRegex = /^\s*(?:(\d+):)?(\d+(?:.\d+)?)\s*$/;

export const lyricsLineAttachmentRegex = /^\[([^\]]+)\]/;

export const timeLineAttachmentRegex = /<(\d+,\d+)>/g;

export const timeLineAttachmentDurationRegex = /<(\d+)>\s*$/;

export const rangeAttachmentRegex = /<([^,]+,\d+,\d+)>/g;

export const krcLineRegex = /^\[(\d+),(\d+)\](.*)/gm;

export const netEaseInlineTagRegex = /\(0,(\d+)\)([^(]+)(\(0,1\) )?/g;

export const netEaseYrcInlineTagRegex = /\((\d+),(\d+),(\d+)\)([^\(]+)?/g;

export const kugouInlineTagRegex = /<(\d+),(\d+),0>([^<]*)/g;

export const ttpodXtrcLineRegex =
  /^((?:\[[+-]?\d+:\d+(?:\.\d+)?\])+)(?:((?:<\d+>[^<\r\n]+)+)|(.*))$(?:[\r\n]+\[x\-trans\](.*))?/gm;

export const ttpodXtrcInlineTagRegex = /<(\d+)>([^<\r\n]*)/gm;
