import {
  hiraToRoma,
  kanaToHira,
  romaToHira,
} from "@lyricova/components/utils/kanaUtils";

/** A single sound of romaji, such as `a`, `k` or `sh`. */
export interface Sound {
  name: string;
  /** Long vowels and っ, which romaji often leaves out. */
  soft: boolean;
  /** Its place in the text. */
  start: number;
  end: number;
}

/**
 * How each sound can be written, tried in this order. Every pattern has
 * exactly one group, and the one that matches tells which sound it is.
 */
const spellings: [sound: string | null, pattern: string][] = [
  ["っ", "([bcdfghjkpqrstvwyz])(?=\\1)"],
  ["っ", "(xtu|t(?=ch))"],
  ["sh", "(sh|sy|s(?=i))"],
  ["ch", "(ch|[tc]y|th?(?=i))"],
  ["ts", "(ts|tw?(?=u))"],
  ["j", "(jy?|[zd]y|[zd]h?(?=i))"],
  ["z", "(dz|dw?(?=u)|z)"],
  ["f", "(f|ph|h(?=u))"],
  ["n", "(n|m(?=[bmp]))"],
  ["b", "([bv])"],
  ["k", "([ckq])"],
  ["r", "([lr])"],
  ["ー", "([-ー~〜\u0304])"],
  ["\n", "(\n)"],
  // Numbers don't tell how they are read.
  ["#", "(\\p{N}+)"],
  // The w of を, the x of small kana and the h of "ah" are silent.
  [null, "(wh?(?=o)|wy|x|h(?![aiueoy]))"],
  // Anything else sounds as it is written.
  ["", "([a-z])"],
];
const soundPattern = new RegExp(
  spellings.map(([, pattern]) => pattern).join("|"),
  "giu",
);

/** Write long vowels as a vowel and a mark: ō and ô become o and U+0304. */
export const normalizeRomaji = (romaji: string) =>
  romaji.normalize("NFKD").replaceAll("\u0302", "\u0304");

/** Split romaji into sounds, whichever way it is spelled. */
export function soundsOf(romaji: string): Sound[] {
  const sounds: Sound[] = [];
  let vowel = "";
  for (const match of romaji.matchAll(soundPattern)) {
    const [spelling] = match;
    const [sound] = spellings[match.indexOf(spelling, 1) - 1];
    if (sound === null) continue;
    const name = sound || spelling.toLowerCase();
    const isVowel = /^[aiueo]$/.test(name);
    const isLong =
      name === vowel || ["ou", "ei"].includes(vowel + name) || name === "ー";
    const start = match.index;
    sounds.push({
      name,
      soft: isLong || name === "っ",
      start,
      end: start + spelling.length,
    });
    if (name !== "ー") vowel = isVowel ? name : "";
  }
  return sounds;
}

/** What is heard, whatever the length of its vowels. */
export const pronunciation = (sounds: Sound[]) =>
  sounds
    // The first vowel only seems long because of the word before it.
    .filter(({ name, soft }, i) => !soft || (i === 0 && /[aiueo]/.test(name)))
    .map(({ name }) => name)
    .join(" ");

export const kanaToRomaji = (kana: string) =>
  hiraToRoma(kanaToHira(kana.normalize("NFKC")));

/** Write sounds from a text in kana, or as they are if that isn't Japanese. */
export function writeInKana(sounds: Sound[], text: string): string {
  const { start } = sounds[0];
  const last = sounds.at(-1)!;
  const romaji = text.slice(start, last.end).normalize("NFC");
  if (/[lqx]|c(?!c?h)/i.test(romaji)) return romaji;
  // The first p of ippo is いっ, not a p.
  const isCutShort = last.name === "っ";
  const kana = romaToHira(
    text
      .slice(start, isCutShort ? last.start : last.end)
      .normalize("NFC")
      .replaceAll(/\s/g, "")
      .replaceAll(/m(?=[bmp])/gi, "n"),
  );
  return /[a-z]/i.test(kana) ? romaji : kana + (isCutShort ? "っ" : "");
}
