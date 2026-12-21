import type { Request, Response } from "express";
import express from "express";
import { MusicFileController } from "./controller/MusicFileController.js";
import { VocaDBImportController } from "./controller/VocaDBImportController.js";
import type { SegmentedTransliterationOptions } from "./utils/transliterate.js";
import {
  transliterate,
  segmentedTransliteration,
} from "./utils/transliterate.js";
import { LyricsProvidersController } from "./controller/LyricsProvidersController.js";
import { PlaylistController } from "./controller/PlaylistController.js";
import { convertMonoruby } from "./utils/monoruby.js";
import { SongController } from "./controller/SongController.js";
import { LLMController } from "./controller/LLMController.js";
import { LyricovaAdminApiController } from "./controller/LyricovaAdminController.js";
import { LyricovaPublicApiController } from "./controller/LyricovaPublicController.js";
import { EntriesController } from "./controller/EntriesController.js";
import { TagsController } from "./controller/TagsController.js";
import generateRssFeed from "./utils/rss.js";
import { ArtistsController } from "./controller/ArtistsController.js";
import { AlignmentController } from "./controller/AlignmentController.js";
import { DocsController } from "./controller/DocsController.js";
import { FontsController } from "./controller/FontsController.js";

export default (app: express.Express) => {
  const apiRouter = express.Router();
  app.use("/api", apiRouter);

  // API Routes
  const musicFileController = new MusicFileController();
  apiRouter.use("/files", musicFileController.router);

  const songController = new SongController();
  apiRouter.use("/songs", songController.router);

  const artistsController = new ArtistsController();
  apiRouter.use("/artists", artistsController.router);

  const vocaDBImportController = new VocaDBImportController();
  apiRouter.use("/vocadb", vocaDBImportController.router);

  const lyricsProvidersController = new LyricsProvidersController();
  apiRouter.use("/lyrics", lyricsProvidersController.router);

  const llmController = new LLMController();
  apiRouter.use("/llm", llmController.router);

  const playlistController = new PlaylistController();
  apiRouter.use("/playlists", playlistController.router);

  const entriesController = new EntriesController();
  apiRouter.use("/entries", entriesController.router);

  const alignmentController = new AlignmentController();
  apiRouter.use("/alignment", alignmentController.router);

  const fontsController = new FontsController();
  apiRouter.use("/fonts", fontsController.router);

  const docsController = new DocsController();
  apiRouter.use("/", docsController.router);

  apiRouter.get("/transliterate/:text", async (req, res) => {
    res.type("text/plain").send(await transliterate(req.params.text));
  });

  apiRouter.get("/segTransliterate", async (req: Request, res: Response) => {
    const text = req.query.text;
    if (typeof text !== "string") {
      return res.status(400).json({ error: "Expected one text parameter." });
    }
    try {
      const result = await segmentedTransliteration(text, {
        language: req.query.lang as SegmentedTransliterationOptions["language"],
        type: req.query.type as SegmentedTransliterationOptions["type"],
        convertMonoruby,
      });
      res.json(result);
    } catch (e) {
      console.error(e);
      res.sendStatus(502);
    }
  });

  const adminApiRouter = new LyricovaAdminApiController();
  apiRouter.use("/", adminApiRouter.router);

  const publicApiRouter = new LyricovaPublicApiController();
  apiRouter.use("/", publicApiRouter.router);

  const tagsController = new TagsController();
  apiRouter.use("/tags", tagsController.router);

  app.get("/feed", async (req: Request, res: Response) => {
    const xml = await generateRssFeed();
    res.set("Content-Type", "application/rss+xml");
    res.send(xml);
  });
};
