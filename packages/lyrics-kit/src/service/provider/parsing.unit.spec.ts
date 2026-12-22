import type { AxiosStatic } from "axios";
import { LyricsSearchRequest } from "../lyricsSearchRequest.js";
import { QQMusicProvider } from "./qqMusic.js";
import { SongleProvider } from "./songle.js";
import { SyairProvider } from "./syair.js";
import { ViewLyricsProvider } from "./viewLyrics.js";

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("axios", () => ({ default: { get, post } }));
vi.mock("./helpers/qqMusic/decoder.js", () => ({
  decodeQrc: (decoded: string) => decoded,
}));

const request = LyricsSearchRequest.fromInfo("Test", "Artist", 2);
const qqToken = {
  id: 1,
  mid: "1",
  title: "Test",
  interval: 2,
  singer: [],
  album: { title: "Album" },
};

async function mockJsonpResponse(data: string) {
  // Replace only the transport so Axios still runs the provider's transform.
  const { default: axios } = await vi.importActual<{ default: AxiosStatic }>(
    "axios",
  );
  const client = axios.create({
    adapter: async (config) => ({
      config,
      data,
      headers: {},
      status: 200,
      statusText: "OK",
    }),
  });
  post.mockImplementationOnce(client.post);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe("provider document parsing", () => {
  it("reads only the first AtWiki lyrics section, skipping comments and navigation", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    get
      .mockResolvedValueOnce({
        data: { url: "https://atwiki.test/1", data: [] },
      })
      .mockResolvedValueOnce({ data: { error: "No inline text" } })
      .mockResolvedValueOnce({
        status: 200,
        data: `<div id="wikibody"><div>
          <h3>歌詞</h3><!-- section marker -->
          <div>One &amp; two</div><div><a>Link</a></div>
          <div><form>Form</form></div><div>Three</div>
          <h3>Notes</h3><div>Ignored</div>
          <h3>歌詞</h3><div>Another version</div>
        </div></div>`,
      });

    const lyrics = await new SongleProvider().fetchLyrics({
      name: "Test",
      artist: "Artist",
      code: "test",
      id: 1,
      durationSeconds: 2,
    });
    expect(lyrics?.lines.map((line) => line.content)).toEqual([
      "One & two",
      "",
      "Three",
    ]);
  });

  it("keeps concurrent Songle fallbacks tied to their own HTML format", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    get
      .mockResolvedValueOnce({
        data: { url: "https://atwiki.test/1", data: [] },
      })
      .mockResolvedValueOnce({
        data: { url: "https://piapro.jp/t/2", data: [] },
      })
      .mockResolvedValueOnce({ data: { error: "No inline text" } })
      .mockResolvedValueOnce({ data: { error: "No inline text" } })
      .mockResolvedValueOnce({
        status: 200,
        data: '<div id="wikibody"><h3>歌詞</h3><div>One &amp; two</div></div>',
      })
      .mockResolvedValueOnce({
        status: 200,
        data: '<div class="contents_text_txt"><p>First<br/><br />Second<br>!</p><p>Other</p></div>',
      });

    const provider = new SongleProvider();
    const [atwiki, piapro] = await Promise.all(
      [1, 2].map((id) =>
        provider.fetchLyrics({
          name: "Test",
          artist: "Artist",
          code: "test",
          id,
          durationSeconds: 2,
        }),
      ),
    );
    expect(atwiki?.lines.map((line) => line.content)).toEqual(["One & two"]);
    expect(piapro?.lines.map((line) => line.content)).toEqual([
      "First",
      "Second!",
    ]);
  });

  it("decodes Syair search links and preserves line boundaries in the entry", async () => {
    get
      .mockResolvedValueOnce({
        status: 200,
        data: '<div class="li"><a class="title" href="/item?a=1&amp;b=2">A &amp; B</a></div>',
      })
      .mockResolvedValueOnce({
        status: 200,
        data: '<pre id="entry">[00:00.00]One\r\n[00:01.00]A &amp; B</pre>',
      });
    const [lyrics] = await new SyairProvider().getLyrics(request);
    expect(lyrics.metadata.providerToken).toBe("/item?a=1&b=2");
    expect(lyrics.lines.map((line) => line.content)).toEqual(["One", "A & B"]);
  });

  it("keeps ViewLyrics attributes case-insensitive and skips incomplete records", async () => {
    post.mockResolvedValueOnce({
      status: 200,
      data: `<results><fileinfo Link="missing.lrc"/>
        <FileInfo Link="test.lrc" Artist="Artist" Title="A &amp; B" Album="Album" TimeLength="2"/>
      </results>`,
    });
    const results = await new ViewLyricsProvider().searchLyrics(request);
    expect(results).toMatchObject([
      { link: "test.lrc", title: "A & B", timelength: 2 },
    ]);
  });

  it.each(["", ";\n"])(
    "decodes QQ Music's JSONP fallback with suffix %j",
    async (suffix) => {
      const data = {
        lyric: Buffer.from("[00:01.00]A &amp; B").toString("base64"),
        trans: Buffer.from("[00:01.00]First").toString("base64"),
      };
      await mockJsonpResponse(
        `MusicJsonCallback_lrc(${JSON.stringify(data)})${suffix}`,
      );
      const lyrics = await new QQMusicProvider().fetchLyricsLrc(qqToken);
      expect(lyrics?.lines[0]).toMatchObject({ content: "A & B", position: 1 });
      expect(lyrics?.lines[0].attachments.translation("zh")).toBe("First");
    },
  );

  it("reports a malformed QQ Music response instead of accepting trailing script", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await mockJsonpResponse("MusicJsonCallback_lrc({}); trailing");
    const lyrics = await new QQMusicProvider().fetchLyricsLrc(qqToken);
    expect(lyrics).toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      new SyntaxError("Invalid JSONP response"),
    );
  });

  it("preserves QQ Music XML attributes, CDATA and word timing in both QRC formats", async () => {
    const xml = `<QrcInfos><Lyric_1 LyricContent="[1000,500]A&amp;B(1000,500)&#10;[1500,500]C(1500,500)"/></QrcInfos>`;
    const translation = "[00:01.00]First\n[00:01.50]Second";
    const success = (data: object) => ({
      status: 200,
      data: { code: 0, request: { code: 0, data } },
    });
    post
      .mockResolvedValueOnce(success({ session: { uid: 1, sid: "test" } }))
      .mockResolvedValueOnce(
        success({ qrc_t: 1, lyric: xml, trans_t: 1, trans: translation }),
      )
      .mockResolvedValueOnce({
        status: 200,
        data: `<!--<lyric><content><![CDATA[${xml}]]></content><contentts><![CDATA[${translation}]]></contentts></lyric>-->`,
      });

    const provider = new QQMusicProvider();
    const current = await provider.fetchLyricsQrc(qqToken);
    const legacy = await provider.fetchLyricsLegacyQrc(qqToken);
    for (const lyrics of [current, legacy]) {
      expect(lyrics?.lines[0].content).toBe("A&B");
      expect(lyrics?.lines[0].attachments.timeTag?.tags).toMatchObject([
        { index: 0, timeTag: 0 },
        { index: 3, timeTag: 0.5 },
      ]);
      expect(lyrics?.lines[1]).toMatchObject({ content: "C", position: 1.5 });
      expect(lyrics?.lines[1].attachments.translation("zh")).toBe("Second");
    }
  });
});
