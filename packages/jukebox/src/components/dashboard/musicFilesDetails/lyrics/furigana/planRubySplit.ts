import { kanaToHira } from "@lyricova/components/utils/kanaUtils";
import { validateFuriganaAnnotations } from "@/components/public/lyrics/glyph/furiganaValidation";
import type { RangeAttributeLabelJSON } from "lyrics-kit/core";
import { applyFuriganaMappingsToLine } from "./applyFuriganaMappings";
import { readingChoices, type FuriganaLine } from "./wordReadings";

export function validLabels(text: string, labels: RangeAttributeLabelJSON[]) {
  return !validateFuriganaAnnotations(
    text,
    labels.map(({ content, range: [leftIndex, rightIndex] }) => ({
      content,
      leftIndex,
      rightIndex,
    })),
  ).issues.length;
}

export function planRubySplit(
  line: FuriganaLine,
  label: RangeAttributeLabelJSON,
  generated: string[][],
) {
  const [left, right] = label.range;
  const base = line.content.slice(left, right);
  const candidates = readingChoices(line, label.range).map((c) => c.segments);
  const fallback = applyFuriganaMappingsToLine(
    line.content,
    [label],
    generated,
  );
  let ptr = 0;
  candidates.push(
    fallback.filter(([text]) => {
      ptr += text.length;
      return ptr > left && ptr <= right;
    }),
  );
  const partitions = new Map<string, RangeAttributeLabelJSON[]>();
  for (const segments of candidates) {
    if (segments.length < 2 || segments.map((s) => s[0]).join("") !== base)
      continue;
    let index = left,
      offset = 0;
    const labels: RangeAttributeLabelJSON[] = [];
    for (const [part, reading] of segments) {
      const original = label.content.slice(offset, offset + reading.length);
      if (!part || !reading || kanaToHira(original) !== kanaToHira(reading))
        break;
      labels.push({ content: original, range: [index, index + part.length] });
      index += part.length;
      offset += original.length;
    }
    if (
      index === right &&
      offset === label.content.length &&
      validLabels(line.content, labels)
    )
      partitions.set(JSON.stringify(labels), labels);
  }
  if (partitions.size === 1)
    return { status: "ready", labels: [...partitions.values()][0] } as const;
  return {
    status: partitions.size ? "ambiguous" : "indivisible",
    labels: [label],
  } as const;
}
