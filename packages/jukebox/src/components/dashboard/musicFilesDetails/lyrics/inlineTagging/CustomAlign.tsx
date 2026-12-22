import { kanaToHira } from "@lyricova/components";
import { FURIGANA, type LyricsJSON } from "lyrics-kit/core";
import { z } from "zod";
import { InlineAlignmentButton, setLineTags } from "./InlineAlignmentButton";

function lyricsToHiragana(lyrics: LyricsJSON): string {
  const kanaLyrics = lyrics.lines
    .map((line) => {
      const furigana = line.attachments?.[FURIGANA]?.attachment ?? [];
      let result = "";
      let ptr = 0;
      furigana.forEach(({ content, range: [start, end] }) => {
        if (start >= line.content.length || end > line.content.length) return;
        if (start > ptr) {
          result += line.content.substring(ptr, start);
        }
        result += content;
        ptr = end;
      });
      if (ptr < line.content.length) result += line.content.substring(ptr);
      return result;
    })
    .join("\n");
  return kanaToHira(kanaLyrics);
}

const alignmentResultSchema = z.object({
  alignedTokens: z.array(
    z.array(z.tuple([z.string(), z.number(), z.number()])),
  ),
  segmentResults: z.object({ line_tokens: z.array(z.array(z.string())) }),
});

function applyAlignment(lyrics: LyricsJSON, result: unknown) {
  const parsed = alignmentResultSchema.safeParse(result);
  if (!parsed.success) throw new Error("Invalid custom alignment result.");
  const alignmentResult = parsed.data;

  const hiraKataRegex =
    /[\p{Script=Hira}\p{Script=Kana}ー][ぁぃぅぇぉゃゅょァィゥェォャュョ]?/gu;

  const fullTokens = alignmentResult.alignedTokens.reduce(
    (acc, token) => {
      acc.push(...token);
      return acc;
    },
    [] as [string, number, number][],
  );
  const lineTokens = alignmentResult.segmentResults.line_tokens.map(
    (tokens) => {
      const line = [];
      for (const token of tokens) {
        if (!fullTokens.length) break;
        while (fullTokens.length && fullTokens[0][0] !== token) {
          console.warn("Token mismatch", token, fullTokens[0], tokens);
          fullTokens.shift();
        }
        const match = fullTokens.shift();
        if (!match) throw new Error("Invalid alignment tokens.");
        line.push(match);
      }
      return line;
    },
  );

  const lines = lineTokens.map((l) => {
    const segments = l.map((v) => {
      return {
        hira: kanaToHira(v[0].trim()),
        start: v[1],
        end: v[2],
      };
    });
    return segments;
  });

  if (!lines.some((line) => line.length)) {
    throw new Error("No timing information in the custom alignment result.");
  }
  const lyricsLines = lyrics.lines;
  let lyricsLinePtr = 0;
  lines.forEach((segments) => {
    if (segments.length < 1) {
      return;
    }

    while (
      lyricsLinePtr < lyricsLines.length &&
      !lyricsLines[lyricsLinePtr].content.match(hiraKataRegex) &&
      !lyricsLines[lyricsLinePtr].attachments?.[FURIGANA]?.attachment?.length
    ) {
      lyricsLinePtr++;
    }

    const lyricsLine = lyricsLines[lyricsLinePtr];
    if (!lyricsLine) throw new Error("Alignment does not match the lyrics.");
    const charQueue: { start: number; end: number; char: string }[] = [];
    let charQueuePtr = 0;
    let charQueueStart = Infinity;
    (
      lyricsLines[lyricsLinePtr].attachments?.[FURIGANA]?.attachment ?? []
    ).forEach(({ content, range: [start, end] }) => {
      if (start >= lyricsLine.content.length || end > lyricsLine.content.length)
        return;
      if (start > charQueuePtr) {
        lyricsLine.content
          .substring(charQueuePtr, start)
          .matchAll(hiraKataRegex)
          .forEach((match) => {
            charQueueStart = Math.min(
              charQueueStart,
              charQueuePtr + match.index,
            );
            charQueue.push({
              start: charQueuePtr + match.index,
              end: charQueuePtr + match.index + match[0].length,
              char: match[0],
            });
          });
      }
      content.matchAll(hiraKataRegex).forEach(([c]) => {
        charQueueStart = Math.min(charQueueStart, start);
        charQueue.push({
          start,
          end,
          char: c,
        });
      });
      charQueuePtr = end;
    });
    if (charQueuePtr < lyricsLine.content.length) {
      lyricsLine.content
        .substring(charQueuePtr)
        .matchAll(hiraKataRegex)
        .forEach((match) => {
          charQueueStart = Math.min(charQueueStart, charQueuePtr + match.index);
          charQueue.push({
            start: charQueuePtr + match.index,
            end: charQueuePtr + match.index + match[0].length,
            char: match[0],
          });
        });
    }

    if (!isFinite(charQueueStart)) {
      console.warn("No characters found in line", lyricsLine.content);
      return;
    }

    const startOffset = segments[0].start;

    const tags: number[][] = Array(lyricsLine.content.length + 1)
      .fill(null)
      .map((): number[] => []);
    tags[charQueueStart].push(startOffset);

    let prevChar = "";
    let accumulatedTime = 0;

    for (const { hira, end } of segments) {
      if (!charQueue.length) {
        console.warn(
          "No more characters to process",
          hira,
          lyricsLine.content,
          segments,
        );
        break;
      }
      const head = charQueue.shift()!;
      head.char = kanaToHira(head.char);
      if (head.char !== hira && head.char === "ー" && prevChar) {
        if ("あかさたなはまやらわがざだはぱ".includes(prevChar))
          head.char = "あ";
        else if ("いきしちにひみりぎじぢびぴ".includes(prevChar))
          head.char = "い";
        else if ("うくすつぬふむゆるゔぐずづぶぷ".includes(prevChar))
          head.char = "う";
        else if ("えけせてねへめれげぜでべぺ".includes(prevChar))
          head.char = "え";
        else if ("おこそとのほもよろごぞどぼぽ".includes(prevChar))
          head.char = "お";
      } else if (head.char !== hira && head.char === "でぃ") {
        head.char = "ぢ";
      } else if (head.char !== hira && head.char === "でゅ") {
        head.char = "ぢゅ";
      } else if (head.char !== hira && head.char === "てぃ") {
        head.char = "ち";
      } else if (head.char !== hira && head.char === "てゅ") {
        head.char = "ちゅ";
      }

      if (head.char !== hira) {
        console.warn(
          "Character mismatch",
          head.char,
          hira,
          lyricsLine.content,
          JSON.stringify(segments),
        );
        continue;
      }
      accumulatedTime = end;
      if (
        charQueue.length &&
        charQueue[0].start === head.start &&
        charQueue[0].end === head.end
      ) {
        // If next character is in the same group, insert at start position
        tags[head.start].push(accumulatedTime);
      } else if (charQueue.length) {
        // If next character is not in the same group, insert at their start position
        const nextStart = charQueue[0].start;
        tags[nextStart].push(accumulatedTime);
      } else {
        // If this is the last character, insert at its end position
        tags[head.end].push(accumulatedTime);
      }

      prevChar = hira;
    }

    setLineTags(lyricsLine, tags, startOffset);
    lyricsLinePtr++;
  });
}

export function CustomAlign({ fileId }: { fileId: number }) {
  return (
    <InlineAlignmentButton
      key={fileId}
      fileId={fileId}
      label="Custom"
      tooltip="Generate inline tagging from custom align implementation"
      url="/api/alignment/custom"
      formatLyrics={lyricsToHiragana}
      applyResult={applyAlignment}
    />
  );
}
