import type { Request, Response, NextFunction } from "express";
import { requireNumericParams } from "../utils/numericParam.js";
import { Router } from "express";
import { getJson, getText, HttpError } from "../utils/httpFetch.js";
import { parseHmikuPage, parseHmikuSearch } from "../utils/hmiku.js";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "../drizzle/client.js";
import { Songs } from "../drizzle/schema.js";
import type { SongForApiContract } from "../types/vocadb.js";
import { LyricsProviderManager, LyricsSearchRequest } from "lyrics-kit/service";
import { adminOnlyMiddleware } from "../utils/adminOnlyMiddleware.js";

export class LyricsProvidersController {
  public router: Router;

  private lyricsProvider: LyricsProviderManager;

  constructor() {
    this.router = Router();
    requireNumericParams(this.router, "id");
    this.router.get("/hmiku", adminOnlyMiddleware, this.hmikuAtWiki);
    this.router.get("/hmiku/:id", adminOnlyMiddleware, this.hmikuAtWikiSingle);
    this.router.get("/vocadb/:id", this.vocaDBSingle);
    this.router.get("/lyrics-kit", adminOnlyMiddleware, this.lyricsKit);
    this.lyricsProvider = new LyricsProviderManager();
  }

  public hmikuAtWiki = async (req: Request, res: Response) => {
    const keyword = req.query.q;
    if (!keyword) {
      return res.status(400).json({
        status: 400,
        error: "No keyword provided on parameter `q`.",
      });
    }
    const response = await getText("https://w.atwiki.jp/hmiku/", {
      cmd: "wikisearch",
      keyword: keyword,
    });
    if (response.status !== 200) {
      return res.status(500).json({
        status: response.status,
        error: response.data,
      });
    }
    return res.json(parseHmikuSearch(response.data));
  };

  public hmikuAtWikiSingle = async (req: Request, res: Response) => {
    const id = req.params.id as string;
    const response = await getText(
      `https://w.atwiki.jp/hmiku/pages/${id}.html`,
    );
    if (response.status === 404) {
      return res.status(404).json({
        status: 404,
        error: "Not found",
      });
    }
    if (response.status !== 200) {
      return res.status(500).json({
        status: response.status,
        error: response.data,
      });
    }
    const { title, bodyText, lyrics } = parseHmikuPage(response.data);
    const furigana = bodyText.match(/.+(?=【登録タグ)/)?.[0] ?? null;
    return res.json({ id, title, furigana, lyrics });
  };

  public vocaDBSingle = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const id = req.params.id as string;
      const elm = await db.query.Songs.findFirst({
        where: and(eq(Songs.id, parseInt(id)), isNull(Songs.deletionDate)),
      });
      if (elm) {
        const vocaDbJson = elm.vocaDbJson as SongForApiContract | null;
        if (vocaDbJson?.lyrics && vocaDbJson.lyrics.length) {
          return res.json(vocaDbJson.lyrics);
        } else if (vocaDbJson?.originalVersionId) {
          return res.redirect(`${vocaDbJson.originalVersionId}`);
        }
        return res.json([]);
      }
      const resp = await getJson<SongForApiContract>(
        `https://vocadb.net/api/songs/${id}`,
        { fields: "Lyrics" },
      );
      if (resp.lyrics && resp.lyrics.length) {
        return res.json(resp.lyrics);
      } else {
        if (resp.originalVersionId) {
          return res.redirect(`${resp.originalVersionId}`);
        }
        return res.json([]);
      }
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) {
        return res.status(404).json({
          status: 404,
          error: "Not found",
        });
      }
      next(e);
    }
  };

  public lyricsKit = async (req: Request, res: Response) => {
    const artists = req.query.artists as string,
      title = req.query.title as string;
    const useLRCX = parseInt(req.query.useLRCX as string) === 1;
    const duration = parseFloat(req.query.duration as string) || 0;
    if (title === undefined || artists === undefined) {
      return res.status(400).json({
        status: 400,
        error: "Query parameter `title` and `artists` are required.",
      });
    }
    const lyrics = await this.lyricsProvider.getLyrics(
      LyricsSearchRequest.fromInfo(title, artists, duration),
    );
    return res.json(
      lyrics.map((lrc) => {
        return {
          lyrics: useLRCX ? lrc.toString() : lrc.toPlainLRC(),
          quality: lrc.quality,
          isMatched: lrc.isMatched(),
          metadata: lrc.metadata,
          tags: lrc.idTags,
        };
      }),
    );
  };
}
