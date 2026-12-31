import type { FuriganaGroup } from "../state/sliceTypes";

/**
 * @example
 * baseText: "VOCALOIDが大好き"
 * furiganaText: "ボー;,カ;,ロ;,イ,ド,,だい,す,"
 * result: [["VO", "ボー"], ["CA", "カ"], ["LO", "ロ"], ["I", "イ"], ["D", "ド"], "が", ["大", "だい"], ["好", "す"], "き"]
 *
 * Constraints:
 * furiganaText matches /^.*(;*,.*)*$/
 * furiganaText.count(";") + furiganaText.count(",") == [...baseText].length - 1
 */
export function codeToFuriganaGroups(
  baseText: string,
  furiganaText: string,
): FuriganaGroup[] {
  const result: FuriganaGroup[] = [];

  if (baseText && furiganaText) {
    // Split the furiganaText into segments by commas
    const segments = furiganaText.split(",");
    // Not every character is a single UTF-16 code unit.
    const chars = [...baseText];

    let baseIndex = 0;

    for (let i = 0; i < segments.length && baseIndex < chars.length; i++) {
      const segment = segments[i];

      if (segment === "") {
        // Empty segment means no furigana for this character
        result.push(chars[baseIndex]);
        baseIndex++;
      } else {
        // Count semicolons to determine group size
        const semicolonCount = (segment.match(/;/g) || []).length;
        // Remove semicolons to get the actual furigana
        const furigana = segment.replace(/;/g, "");

        // Calculate how many characters to group together
        const groupSize = semicolonCount + 1; // +1 for the current character

        // Extract the base group from baseText
        const baseGroup = chars
          .slice(baseIndex, baseIndex + groupSize)
          .join("");

        // Add the [baseGroup, furigana] pair to the result
        result.push([baseGroup, furigana]);

        // Move index forward by the group size
        baseIndex += groupSize;
      }
    }

    // Add any remaining characters from baseText
    if (baseIndex < chars.length) {
      result.push(chars.slice(baseIndex).join(""));
    }
  } else if (baseText) {
    result.push(baseText);
  }

  return result;
}

export function furiganaGroupsToCode(furiganaGroups: FuriganaGroup[]): {
  baseText: string;
  furiganaText: string;
} {
  let baseText = "";
  const furiganas: string[] = [];

  for (const group of furiganaGroups) {
    if (Array.isArray(group)) {
      const [base, furigana] = group;
      baseText += base;
      furiganas.push(furigana + ";".repeat([...base].length - 1));
    } else {
      baseText += group;
      [...group].forEach(() => furiganas.push(""));
    }
  }

  return { baseText, furiganaText: furiganas.join(",") };
}
