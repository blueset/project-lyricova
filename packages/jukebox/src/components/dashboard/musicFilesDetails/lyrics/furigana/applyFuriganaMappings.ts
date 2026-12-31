interface FuriganaLabel {
  content: string;
  range: [number, number];
}

interface IndexedGroup {
  base: string;
  furigana: string;
  start: number;
  end: number;
}

type FuriganaGroup = [string, string];

export function applyFuriganaMappingsToLine(
  content: string,
  labels: FuriganaLabel[],
  generatedGroups: string[][],
): FuriganaGroup[] {
  const indexedGroups: IndexedGroup[] = [];
  let generatedPosition = 0;
  for (const group of generatedGroups) {
    const [base, furigana] = group;
    if (base == null || furigana == null) {
      return labelsToGroups(content, labels);
    }
    indexedGroups.push({
      base,
      furigana,
      start: generatedPosition,
      end: generatedPosition + base.length,
    });
    generatedPosition += base.length;
  }

  if (generatedPosition !== content.length) {
    return labelsToGroups(content, labels);
  }

  const result: FuriganaGroup[] = [];
  let position = 0;

  for (const label of labels.toSorted((a, b) => a.range[0] - b.range[0])) {
    const [start, end] = label.range;
    if (start > position) {
      const plain = content.substring(position, start);
      result.push([plain, plain]);
    }

    const base = content.substring(start, end);
    const mappedGroups = indexedGroups.filter(
      (group) => group.start >= start && group.end <= end,
    );
    const isExactMapping =
      end - start > 1 &&
      mappedGroups.length > 1 &&
      mappedGroups[0]?.start === start &&
      mappedGroups.at(-1)?.end === end &&
      mappedGroups.map((group) => group.base).join("") === base &&
      mappedGroups.map((group) => group.furigana).join("") === label.content;

    if (isExactMapping) {
      result.push(
        ...mappedGroups.map(
          ({ base, furigana }): FuriganaGroup => [base, furigana],
        ),
      );
    } else {
      result.push([base, label.content]);
    }
    position = end;
  }

  if (position < content.length) {
    const plain = content.substring(position);
    result.push([plain, plain]);
  }

  return result;
}

/** A stretch of a line that shares one furigana, or has none. */
export interface LinePart {
  text: string;
  furigana?: string;
  range: [start: number, end: number];
}

/** Split a line where furigana starts and ends. */
export function splitAtFurigana(
  content: string,
  labels: FuriganaLabel[],
): LinePart[] {
  const result: LinePart[] = [];
  let position = 0;
  function addPlain(end: number) {
    if (end <= position) return;
    const range: LinePart["range"] = [position, end];
    result.push({ text: content.substring(position, end), range });
  }

  for (const { content: furigana, range } of labels.toSorted(
    (a, b) => a.range[0] - b.range[0],
  )) {
    addPlain(range[0]);
    result.push({ text: content.substring(...range), furigana, range });
    position = range[1];
  }
  addPlain(content.length);
  return result;
}

/** The furigana in a line's text, whose plain text reads as itself. */
export function groupsToLabels(groups: FuriganaGroup[], start = 0) {
  const labels: FuriganaLabel[] = [];
  let position = start;
  for (const [base, content] of groups) {
    const range: FuriganaLabel["range"] = [position, (position += base.length)];
    if (content !== base) labels.push({ content, range });
  }
  return labels;
}

/** Give a part of a line this furigana, in place of all it has now. */
export const replaceLabels = (
  labels: FuriganaLabel[],
  [start, end]: FuriganaLabel["range"],
  groups: FuriganaGroup[],
) =>
  [
    ...labels.filter(({ range }) => range[1] <= start || range[0] >= end),
    ...groupsToLabels(groups, start),
  ].toSorted((a, b) => a.range[0] - b.range[0]);

/** A line's text with its furigana. Plain text reads as itself. */
export const labelsToGroups = (content: string, labels: FuriganaLabel[]) =>
  splitAtFurigana(content, labels).map(
    ({ text, furigana = text }): FuriganaGroup => [text, furigana],
  );
