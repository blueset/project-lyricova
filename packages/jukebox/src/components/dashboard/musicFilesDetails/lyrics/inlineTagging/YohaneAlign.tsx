import { hiraToRoma, kanaToHira, romaToHira } from "@lyricova/components";
import { FURIGANA, type LyricsJSON } from "lyrics-kit/core";
import { InlineAlignmentButton, setLineTags } from "./InlineAlignmentButton";

function lyricsToRomaji(lyrics: LyricsJSON): string {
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
  return hiraToRoma(kanaToHira(kanaLyrics));
}

function assToInlineTags(lyrics: LyricsJSON, ass: unknown) {
  if (typeof ass !== "string") throw new Error("Invalid Yohane result.");

  const hiraKataRegex =
    /[\p{Script=Hira}\p{Script=Kana}ー][ぁぃぅぇぉゃゅょァィゥェォャュョ]?/gu;

  const lines = ass
    .split("\n")
    .filter((l) => l.startsWith("Dialogue:"))
    .map((l) => {
      // Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
      const cols = l.split(",");
      const start = cols[1];
      const text = cols[9];
      const startOffset = start
        .split(":")
        .map(parseFloat)
        .reduce((acc, v) => acc * 60 + v);
      const segments = [
        ...text.matchAll(/\{\\k(\d+)\}([^\{]+)/g).map((v) => {
          return {
            hira: romaToHira(v[2].trim()).replace(/^[kstnhmyrwgdbp]$/, "っ"),
            word: v[2].trim(),
            length: parseInt(v[1]),
          };
        }),
      ];
      return {
        startOffset,
        segments,
      };
    });

  if (!lines.some((line) => line.segments.length)) {
    throw new Error("No timing information in the Yohane result.");
  }
  const lyricsLines = lyrics.lines;
  let lyricsLinePtr = 0;
  lines.forEach(({ startOffset, segments }) => {
    if (!Number.isFinite(startOffset)) throw new Error("Invalid start time.");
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

    const tags: number[][] = Array(lyricsLine.content.length + 1)
      .fill(null)
      .map((): number[] => []);
    tags[charQueueStart].push(startOffset);

    let prevChar = "";
    let accumulatedTime = 0;
    let lastEndIndex = 0;

    for (const { hira, length } of segments) {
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
      lastEndIndex = Math.max(lastEndIndex, head.end);
      head.char = kanaToHira(head.char);
      if (head.char === "ー" && prevChar) {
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
      } else if (head.char === "でぃ") {
        head.char = "ぢ";
      } else if (head.char === "でゅ") {
        head.char = "ぢゅ";
      } else if (head.char === "てぃ") {
        head.char = "ち";
      } else if (head.char === "てゅ") {
        head.char = "ちゅ";
      }

      if (head.char !== hira) {
        console.warn(
          "Character mismatch",
          head.char,
          hira,
          lyricsLine.content,
          segments,
        );
        continue;
      }
      accumulatedTime += length / 100;
      if (
        charQueue.length &&
        charQueue[0].start === head.start &&
        charQueue[0].end === head.end
      ) {
        // If next character is in the same group, insert at start position
        tags[head.start].push(startOffset + accumulatedTime);
      } else if (charQueue.length) {
        // If next character is not in the same group, insert at their start position
        const nextStart = charQueue[0].start;
        tags[nextStart].push(startOffset + accumulatedTime);
      } else {
        // If this is the last character, insert at its end position
        tags[head.end].push(startOffset + accumulatedTime);
      }

      prevChar = hira;
    }

    setLineTags(lyricsLine, tags, startOffset);
    lyricsLinePtr++;
  });
}

export function YohaneAlign({ fileId }: { fileId: number }) {
  return (
    <InlineAlignmentButton
      key={fileId}
      fileId={fileId}
      label="Yohane"
      tooltip="Generate inline tagging from Yohane"
      url="/api/alignment/align"
      formatLyrics={lyricsToRomaji}
      applyResult={assToInlineTags}
    />
  );
}
