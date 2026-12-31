import {
  buildTimeTag,
  Lyrics,
  scanLrcx,
  type SourceRow,
} from "../core/index.js";

describe("LRCX occurrences", () => {
  it("keeps both repetitions independent", () => {
    const lyrics = new Lyrics(
      "[00:01.000][00:05.000]Hi\n" +
        "[00:01.000][00:05.000][tr:fr]Salut\n" +
        "[00:05.000][meta:role]2",
    );
    const rows = new Lyrics(lyrics.toString()).lines.map(
      ({ position, attachments }) => [
        position * 1000,
        attachments.translation("fr"),
        attachments.role,
      ],
    );
    expect(rows).toEqual([
      [1000, "Salut", 0],
      [5000, "Salut", 2],
    ]);
    lyrics.lines[0].attachments.setTranslation("Bonjour", "fr");
    expect(lyrics.lines[1].attachments.translation("fr")).toBe("Salut");
  });

  it("keeps untimed order, inline translations and independent relative marks", () => {
    const lyrics = new Lyrics(
      "[ti:Example]\r\nIntro\r\n[tr:fr]Début\r\n\r\n" +
        "[00:05][00:01][00:03]Hi【Hello】\r\n" +
        "[00:05][00:03][tt]<1001,2><2000>\r\n[00:04]",
    );
    expect(lyrics.idTags.ti).toBe("Example");
    expect(lyrics.lines.map((l) => [l.position, l.content])).toEqual([
      [NaN, "Intro"],
      [NaN, ""],
      [5, "Hi"],
      [1, "Hi"],
      [3, "Hi"],
      [4, ""],
    ]);
    expect(lyrics.lines[0].attachments.translation("fr")).toBe("Début");
    const [first, second, third] = lyrics.lines.slice(2);
    first.attachments.setTranslation("Changed");
    expect(second.attachments.translation()).toBe("Hello");
    expect(second.attachments.timeTag).toBeNull();
    first.attachments.timeTag!.tags[0].index = 1;
    expect(third.attachments.getTag("tt")).toBe("<1001,2><2000>");
  });

  it("exposes ambiguous absolute taps without applying them to different starts", () => {
    const source = "[ti:🎵]\r\n[00:01][00:05]Hi\n[00:01][00:05][tags]1001\r";
    const rows: SourceRow[] = scanLrcx(source);
    expect(rows).toEqual([
      {
        line: 1,
        span: [0, 7],
        startsMs: [],
        kind: "header",
        tag: "ti",
        body: "🎵",
      },
      {
        line: 2,
        span: [9, 25],
        startsMs: [1000, 5000],
        kind: "text",
        body: "Hi",
      },
      {
        line: 3,
        span: [26, 50],
        startsMs: [1000, 5000],
        kind: "attachment",
        tag: "tags",
        body: "1001",
      },
      { line: 4, span: [51, 51], startsMs: [], kind: "blank", body: "" },
    ]);
    for (const line of new Lyrics(source).lines) {
      expect(line.attachments.getTag("tags")).toBeUndefined();
    }
  });
});

describe("LRCX milliseconds", () => {
  it("rounds before splitting minutes and exposes colliding starts", () => {
    expect(buildTimeTag(59.9996)).toBe("01:00.000");
    expect(scanLrcx("[00:59.9996][01:00]Hi")[0].startsMs).toEqual([
      60000, 60000,
    ]);
  });

  it("rounds seconds to milliseconds for offsets and durations", () => {
    const lyrics = new Lyrics("[00:01]Hi\n[00:01][tt]<0,0><1001>");
    lyrics.timeDelay = 1.001;
    expect(lyrics.offset).toBe(1001);
    expect(lyrics.lines[0].attachments.timeTag?.durationMSec).toBe(1001);
  });

  it("preserves relative times, duration suffixes and absolute taps twice", () => {
    const source = [
      "[00:01.000]Hi",
      "[00:01.000][tt]<1001,2><2000>",
      "[00:01.000][tags]1001/1002,,2001",
      "[00:03.000]Hi",
      "[00:03.000][tt]<0,0><0>",
      "[00:05.000]Hi",
      "[00:05.000][tt]<0,0>",
    ].join("\n");
    expect(new Lyrics(new Lyrics(source).toString()).toString()).toBe(source);
  });
});
