import Path from "path";
import { writeFile } from "fs/promises";
import type * as YTDlpWrapModule from "yt-dlp-wrap-plus";
import { ARTIST, TITLE } from "../../core/idTagKey.js";
import { LyricsProviderSourceId } from "../lyricsProviderSourceId.js";
import { LyricsSearchRequest } from "../lyricsSearchRequest.js";
import type { YouTubeSearchResult } from "../types/youtube/searchResult.js";

const mockExecPromise = vi.hoisted(() => vi.fn());

vi.mock("yt-dlp-wrap-plus", async (importOriginal) => {
  const { default: YTDlpWrap } = await importOriginal<typeof YTDlpWrapModule>();
  return {
    default: class extends YTDlpWrap {
      execPromise = mockExecPromise;
    },
  };
});

import { YouTubeProvider } from "./youtube.js";

describe("YouTubeProvider yt-dlp integration", () => {
  beforeEach(() => {
    mockExecPromise.mockReset();
  });

  it("reads JSON lines without a trailing newline and prefers manual captions", async () => {
    const resultsFromCli = [
      {
        id: "manual-video",
        title: "Manual Song",
        uploader: "Uploader",
        duration: 65,
        thumbnail: "https://example.test/thumb.jpg",
        webpage_url: "https://www.youtube.com/watch?v=manual-video",
        subtitles: {
          ja: [{ ext: "json3" }],
          en: [{ ext: "vtt" }],
        },
        automatic_captions: {
          ja: [{ ext: "json3" }],
          en: [{ ext: "json3" }],
        },
      },
      {
        id: "second",
        title: "Second",
        duration: 32,
        subtitles: { zh: [{ ext: "json3" }] },
      },
    ];
    mockExecPromise.mockResolvedValueOnce(
      resultsFromCli.map((row) => JSON.stringify(row)).join("\r\n\r\n"),
    );

    const provider = new YouTubeProvider();
    const results = await provider.searchLyrics(
      LyricsSearchRequest.fromInfo("Manual Song", "Uploader", 65),
    );

    expect(mockExecPromise).toHaveBeenCalledWith(
      expect.arrayContaining([
        "ytsearch5:Manual Song Uploader",
        "--skip-download",
        "--dump-json",
      ]),
    );
    expect(results).toEqual([
      {
        id: "manual-video",
        title: "Manual Song (ja)",
        thumbnail: "https://example.test/thumb.jpg",
        uploader: "Uploader",
        durationText: "1:05",
        language: "ja",
        url: "https://www.youtube.com/watch?v=manual-video",
        isAutomatic: false,
      },
      {
        id: "manual-video",
        title: "Manual Song (en)",
        thumbnail: "https://example.test/thumb.jpg",
        uploader: "Uploader",
        durationText: "1:05",
        language: "en",
        url: "https://www.youtube.com/watch?v=manual-video",
        isAutomatic: true,
      },
      {
        id: "second",
        title: "Second (zh)",
        thumbnail: "",
        uploader: "",
        durationText: "0:32",
        language: "zh",
        url: "https://www.youtube.com/watch?v=second",
        isAutomatic: false,
      },
    ]);
  });

  it("downloads JSON3 captions through yt-dlp and parses lyrics metadata", async () => {
    mockExecPromise.mockImplementation(async (args: string[]) => {
      const outputIndex = args.indexOf("-o") + 1;
      const outputTemplate = args[outputIndex];
      const subtitlePath = `${outputTemplate.replace("%(id)s", "caption-video")}.ja.json3`;
      await writeFile(
        subtitlePath,
        JSON.stringify({
          events: [
            {
              tStartMs: 1200,
              dDurationMs: 800,
              segs: [{ utf8: "hello" }, { utf8: "world" }],
            },
          ],
        }),
      );
    });

    const provider = new YouTubeProvider();
    const token: YouTubeSearchResult = {
      id: "caption-video",
      title: "Caption Song (ja)",
      thumbnail: "https://example.test/art.jpg",
      uploader: "Caption Artist",
      durationText: "0:02",
      language: "ja",
      url: "https://www.youtube.com/watch?v=caption-video",
      isAutomatic: true,
    };

    const lyrics = await provider.fetchLyrics(token);
    const args = mockExecPromise.mock.calls[0][0] as string[];

    expect(args.slice(0, 10)).toEqual([
      token.url,
      "--js-runtimes",
      "node",
      "--skip-download",
      "--write-auto-subs",
      "--sub-langs",
      token.language,
      "--sub-format",
      "json3",
      "-o",
    ]);
    expect(Path.basename(args[10])).toBe("%(id)s");
    expect(lyrics.lines[0].content).toBe("hello world");
    expect(lyrics.lines[0].position).toBe(1.2);
    expect(lyrics.idTags[TITLE]).toBe(token.title);
    expect(lyrics.idTags[ARTIST]).toBe(token.uploader);
    expect(lyrics.metadata.source).toBe(LyricsProviderSourceId.youtube);
    expect(lyrics.metadata.providerToken).toBe("caption-video ja");
    expect(lyrics.metadata.artworkURL).toBe(token.thumbnail);
    expect(lyrics.length).toBe(2);
  });
});
