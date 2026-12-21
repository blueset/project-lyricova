import { LyricsProvider } from "./index.js";
import type { LyricsSearchRequest } from "../lyricsSearchRequest.js";
import { Lyrics } from "../../core/lyrics.js";
import axios from "axios";

import { LyricsProviderSourceId } from "../lyricsProviderSourceId.js";
import type { SyairResponseSearchResult } from "../types/syair/searchResult.js";
import { TITLE } from "../../core/idTagKey.js";

const SEARCH_URL = "https://www.lyricsify.com/search";
const LYRICS_URL = "https://www.lyricsify.com/";

export class SyairProvider extends LyricsProvider<SyairResponseSearchResult> {
  // static source = LyricsProviderSource.syair;

  public async searchLyrics(
    request: LyricsSearchRequest,
  ): Promise<SyairResponseSearchResult[]> {
    try {
      const parameters: Record<string, string | number> = {
        page: 1,
      };
      if (request.searchTerm.state === "info") {
        parameters.artist = request.searchTerm.artist;
        parameters.title = request.searchTerm.title;
      } else if (request.searchTerm.state === "keyword") {
        parameters.q = request.searchTerm.keyword;
      }

      const response = await axios.get<string>(SEARCH_URL, {
        params: parameters,
      });
      if (response.status !== 200) {
        console.error(response.data);
        return [];
      }
      const { parseHtml, findAll, textContent } =
        await import("./helpers/html.mjs");
      return findAll(".li > a.title", parseHtml(response.data)).map((link) => ({
        url: link.attribs.href ?? "",
        name: textContent(link),
      }));
    } catch (e) {
      console.error(e);
      return [];
    }
  }
  public async fetchLyrics(
    token: SyairResponseSearchResult,
  ): Promise<Lyrics | undefined> {
    try {
      const response = await axios.get<string>(token.url, {
        baseURL: LYRICS_URL,
        headers: { Referer: "https://www.lyricsify.com/" },
      });
      if (response.status !== 200) {
        console.error(response.data);
        return undefined;
      }
      const content = response.data;
      if (!content) {
        throw new Error("lyric is empty");
      }
      const { parseHtml, findAll, textContent } =
        await import("./helpers/html.mjs");
      const lyricsText = textContent(
        findAll("#entry", parseHtml(content)),
      ).replace(/\r\n/g, "\n");
      const lrc = new Lyrics(lyricsText);
      lrc.idTags[TITLE] = lrc.idTags[TITLE] || token.name;
      lrc.metadata.source = LyricsProviderSourceId.syair;
      lrc.metadata.providerToken = token.url;
      return lrc;
    } catch (e) {
      console.error(e);
      return undefined;
    }
  }
}
