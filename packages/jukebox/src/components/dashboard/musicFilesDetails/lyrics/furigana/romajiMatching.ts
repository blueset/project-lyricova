import {
  kanaToRomaji,
  normalizeRomaji,
  pronunciation,
  soundsOf,
  writeInKana,
  type Sound,
} from "./romajiSounds";

/** A part of a line, compared with the romaji. */
export interface ComparedPart {
  /** Where it is in the line. */
  range: [start: number, end: number];
  /** Its furigana, or its text if that needs none. */
  reading: string;
  /** What the romaji says, if that differs. Empty if it leaves this out. */
  instead?: string;
}

/** What each difference costs. The cheapest way to pair all sounds is used. */
const COST = {
  /** A sound that is wrong, missing or extra. */
  sound: 50,
  /** A missing or extra long vowel or っ. */
  softSound: 20,
  /** A line break in the middle of a line on the other side. */
  lineBreak: 150,
  /** A whole line that only one side has. */
  line: 300,
  /** A word that the romaji leaves out. */
  leftOut: 100,
  /** Reading a whole word differently… */
  reading: 50,
  /** …for each of its sounds, so that it takes no more than it has to… */
  readingSound: 5,
  /** …and for starting or ending in the middle of a romaji word. */
  splitWord: 10,
};
const IMPOSSIBLE = 1e9;

const lineBreak: Sound = { name: "\n", soft: false, start: 0, end: 0 };
/** Stands in for the reading of kanji and numbers without furigana. */
const unread: Sound = { name: "?", soft: false, start: 0, end: 0 };

const isBreak = (sound: Sound | undefined) => !sound || sound.name === "\n";
const isLineEdge = (sounds: Sound[], position: number) =>
  isBreak(sounds[position - 1]) || isBreak(sounds[position]);

/** The cost of a sound that only one side has. */
function costAlone(sound: Sound, atLineEdge: boolean): number {
  if (sound === unread) return IMPOSSIBLE;
  if (isBreak(sound)) return atLineEdge ? 0 : COST.lineBreak;
  return sound.soft ? COST.softSound : COST.sound;
}

/** The cost of hearing one sound where the lyrics have the other. */
function costToPair(written: Sound, heard: Sound): number {
  const isSame =
    written.name === heard.name ||
    (written.soft && heard.soft) ||
    // The particle は is written as wa.
    (written.name === "h" && heard.name === "w");
  if (isSame) return 0;
  const canDiffer = ![written, heard].some(isBreak) && written !== unread;
  return canDiffer ? COST.sound : IMPOSSIBLE;
}

/** For each position where a line ends, where that line starts. */
function lineStarts(sounds: Sound[]): Int32Array {
  let start = 0;
  return Int32Array.from({ length: sounds.length + 1 }, (_, position) => {
    if (!isBreak(sounds[position])) return position;
    const lineStart = start;
    start = position + 1;
    return lineStart;
  });
}

/** A part of a line, with the first and last of its sounds in the lyrics. */
interface Piece extends ComparedPart {
  /** Whether it has a reading that can be wrong, unlike kana. */
  checked: boolean;
  start: number;
  end: number;
}

const [EXTRA, MISSING, PAIRED, REREAD, EXTRA_LINE, MISSING_LINE] = [
  1, 2, 3, 4, 5, 6,
];

/**
 * Pair the sounds of the lyrics with those of the romaji, in order. A checked
 * piece can also be reread: it then takes any syllables in its place, within
 * a line, or none at all. Returns the first and last position in the romaji for
 * each position in the lyrics. They differ where the romaji has extra sounds.
 */
function align(lyrics: Sound[], romaji: Sound[], pieces: Piece[]) {
  // Rows are positions in the lyrics, and columns are those in the romaji.
  const columns = romaji.length + 1;
  const forColumns = (value: (column: number) => number) =>
    Int32Array.from({ length: columns }, (_, column) => value(column));

  const extraCosts = [false, true].map((atLineEdge) =>
    Int32Array.from(romaji, (sound) => costAlone(sound, atLineEdge)),
  );
  // Songs have few different sounds, so work out the costs of each only once.
  const soundCosts = new Map<string, { alone: Int32Array; pair: Int32Array }>();
  function costsOf(sound: Sound) {
    const key = `${sound.name} ${sound.soft}`;
    let costs = soundCosts.get(key);
    if (!costs) {
      costs = {
        alone: forColumns((column) =>
          costAlone(sound, isLineEdge(romaji, column)),
        ),
        pair: Int32Array.from(romaji, (heard) => costToPair(sound, heard)),
      };
      soundCosts.set(key, costs);
    }
    return costs;
  }
  // The cost of starting or ending a new reading, never within a syllable.
  const splitCosts = forColumns((column) => {
    if (isLineEdge(romaji, column)) return 0;
    const before = romaji[column - 1];
    if (romaji[column].start > before.end) return 0;
    return /^[aiueonっー#]$/.test(before.name) ? COST.splitWord : IMPOSSIBLE;
  });

  const rowLines = lineStarts(lyrics);
  const columnLines = lineStarts(romaji);
  const pieceAt = new Map(
    pieces
      .filter(({ checked }) => checked)
      .map((piece) => [piece.start, piece]),
  );
  /** Where new readings that end at a row start, for each column. */
  const rereads = new Map<number, { row: number; from: Int32Array }>();

  /** The last step of the cheapest way to each position. */
  const steps = new Uint8Array((lyrics.length + 1) * columns);
  let costs = new Int32Array(columns).fill(IMPOSSIBLE);
  let nextCosts = new Int32Array(columns);
  let lineCosts = costs;
  let rereadCosts = costs;
  costs[0] = 0;

  for (let row = 0; row <= lyrics.length; row++) {
    const offset = row * columns;
    // The piece that ends here is reread, or the whole line is missing.
    if (rereads.has(row)) {
      for (let column = 0; column < columns; column++) {
        if (rereadCosts[column] < costs[column]) {
          costs[column] = rereadCosts[column];
          steps[offset + column] = REREAD;
        }
      }
    }
    if (rowLines[row] < row) {
      for (let column = 0; column < columns; column++) {
        if (lineCosts[column] + COST.line < costs[column]) {
          costs[column] = lineCosts[column] + COST.line;
          steps[offset + column] = MISSING_LINE;
        }
      }
    }
    // The romaji has more sounds here, or a whole line more.
    const atLineEdge = isLineEdge(lyrics, row);
    const extra = extraCosts[Number(atLineEdge)];
    for (let column = 1; column < columns; column++) {
      const cost = costs[column - 1] + extra[column - 1];
      if (cost < costs[column]) {
        costs[column] = cost;
        steps[offset + column] = EXTRA;
      }
      if (
        atLineEdge &&
        costs[columnLines[column]] + COST.line < costs[column]
      ) {
        costs[column] = costs[columnLines[column]] + COST.line;
        steps[offset + column] = EXTRA_LINE;
      }
    }
    if (atLineEdge) lineCosts = costs.slice();

    // Find where a new reading of the piece that starts here is best started.
    const piece = pieceAt.get(row);
    if (piece) {
      const from = new Int32Array(columns);
      rereads.set(piece.end, { row, from });
      rereadCosts = new Int32Array(columns);
      let cheapest = IMPOSSIBLE;
      for (let column = 0, start = 0; column < columns; column++) {
        cheapest += COST.readingSound;
        if (isBreak(romaji[column - 1])) cheapest = IMPOSSIBLE;
        const cost = cheapest + COST.reading + splitCosts[column];
        const isLeftOut = costs[column] + COST.leftOut < cost;
        rereadCosts[column] = isLeftOut ? costs[column] + COST.leftOut : cost;
        from[column] = isLeftOut ? column : start;
        if (costs[column] + splitCosts[column] < cheapest) {
          cheapest = costs[column] + splitCosts[column];
          start = column;
        }
      }
    }

    // Go on to the next sound of the lyrics, paired or not.
    if (row === lyrics.length) break;
    const { alone, pair } = costsOf(lyrics[row]);
    nextCosts[0] = costs[0] + alone[0];
    steps[offset + columns] = MISSING;
    for (let column = 1; column < columns; column++) {
      const missingCost = costs[column] + alone[column];
      const pairedCost = costs[column - 1] + pair[column - 1];
      const isPaired = pairedCost <= missingCost;
      nextCosts[column] = isPaired ? pairedCost : missingCost;
      steps[offset + columns + column] = isPaired ? PAIRED : MISSING;
    }
    [costs, nextCosts] = [nextCosts, costs];
  }

  // Follow the steps back from the end.
  const first = new Int32Array(lyrics.length + 1);
  const last = new Int32Array(lyrics.length + 1).fill(-1);
  let row = lyrics.length;
  let column = romaji.length;
  while (true) {
    first[row] = column;
    if (last[row] < 0) last[row] = column;
    const step = steps[row * columns + column];
    if (step === REREAD) {
      const { row: start, from } = rereads.get(row)!;
      row = start;
      column = from[column];
    } else if (step === EXTRA_LINE) {
      column = columnLines[column];
    } else if (step === MISSING_LINE) {
      first.fill(column, rowLines[row], row);
      last.fill(column, rowLines[row] + 1, row);
      row = rowLines[row];
    } else if (step) {
      if (step !== EXTRA) row--;
      if (step !== MISSING) column--;
    } else {
      return { first, last };
    }
  }
}

/** Whether some of the words heard, or all of them, have this reading. */
function includesReading(heard: Sound[], reading: string): boolean {
  const edges = heard.flatMap(({ start }, i) =>
    i === 0 || start > heard[i - 1].end ? i : [],
  );
  edges.push(heard.length);
  return edges.some((from, i) =>
    edges
      .slice(i + 1)
      .some((to) => pronunciation(heard.slice(from, to)) === reading),
  );
}

/** The parts of some lyrics, with romaji for those that can be read. */
function splitParts([base, reading]: [base: string, reading: string]) {
  const { length } = base;
  if (base !== reading) {
    const isEnglish = /^[\p{sc=Latn}\p{P}\s]+$/u.test(base);
    const romaji = kanaToRomaji(reading);
    return [{ length, reading, romaji, checked: !isEnglish }];
  }
  return base
    .split(/([\p{sc=Han}\p{N}]+)/u)
    .filter(Boolean)
    .map((text) => {
      const checked = /[\p{sc=Han}\p{N}]/u.test(text);
      const romaji = checked ? "" : kanaToRomaji(text);
      return { length: text.length, reading: text, romaji, checked };
    });
}

/**
 * Compare the furigana of a song with its romaji, by sound. Only readings of
 * kanji and numbers can differ, as kana can't be misread. Lines that the
 * romaji doesn't have are empty.
 */
export function matchRomaji(
  lines: [base: string, reading: string][][],
  romaji: string,
): ComparedPart[][] {
  const text = normalizeRomaji(romaji);
  const heardSounds = soundsOf(text);
  const lyrics: Sound[] = [];
  const pieceLines = lines.map((groups, line) => {
    if (line > 0) lyrics.push(lineBreak);
    const parts = groups.flatMap(splitParts);
    // Sounds depend on those before them, so find them in the whole line.
    const sounds = soundsOf(parts.map((part) => part.romaji).join(""));
    let position = 0;
    let next = 0;
    let textEnd = 0;
    return parts.map(({ length, reading, romaji, checked }): Piece => {
      const start = lyrics.length;
      position += romaji.length;
      while (sounds[next]?.start < position) lyrics.push(sounds[next++]);
      if (checked && lyrics.length === start) lyrics.push(unread);
      const range: Piece["range"] = [textEnd, (textEnd += length)];
      return { range, reading, checked, start, end: lyrics.length };
    });
  });
  const { first, last } = align(lyrics, heardSounds, pieceLines.flat());

  return pieceLines.map((pieces) => {
    const isHeard = pieces.some(({ start, end }) => last[start] < first[end]);
    if (!isHeard) return [];

    const heard = pieces.map(({ checked, start, end }, i) => {
      let from = last[start];
      let to = first[end];
      // Extra sounds next to a word, on the same line, can be part of it.
      if (checked && !pieces[i - 1]?.checked) {
        while (from > first[start] && !isBreak(heardSounds[from - 1])) from--;
      }
      if (checked) {
        while (to < last[end] && !isBreak(heardSounds[to])) to++;
      }
      return heardSounds.slice(from, to).filter((sound) => !isBreak(sound));
    });
    const isSame = (from: number, to: number) =>
      includesReading(
        heard.slice(from, to).flat(),
        pronunciation(lyrics.slice(pieces[from].start, pieces[to - 1].end)),
      );
    const differs = pieces.map(
      ({ checked }, i) => checked && !isSame(i, i + 1),
    );
    /** Whether a piece is heard as one with the next, like 身体 read からだ. */
    function continues(i: number) {
      if (!differs[i] || !differs[i + 1]) return false;
      const end = heard[i].at(-1)?.end;
      const start = heard[i + 1].at(0)?.start;
      return end === undefined || start === undefined || end === start;
    }

    const parts: ComparedPart[] = [];
    for (let from = 0, to = 1; from < pieces.length; from = to++) {
      while (continues(to - 1)) to++;
      const part: ComparedPart = {
        range: [pieces[from].range[0], pieces[to - 1].range[1]],
        reading: pieces
          .slice(from, to)
          .map(({ reading }) => reading)
          .join(""),
      };
      const sounds = heard.slice(from, to).flat();
      const said = pronunciation(sounds);
      const isUnclear =
        // Digits don't tell how they are read.
        /^#( #)*$/.test(said) ||
        (!said && lyrics[pieces[from].start] === unread);
      if (differs[from] && !isSame(from, to) && !isUnclear) {
        // Nothing is said if the romaji has this line, but not this word.
        part.instead = said && writeInKana(sounds, text);
      }
      parts.push(part);
    }
    return parts;
  });
}
