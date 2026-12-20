import { MUSIC_FILES_PATH, YTDLP_PATH } from "../../../utils/secret.js";
import { saveMusicDownload } from "../../../utils/musicDownload.js";
import { swapExt } from "../../../utils/path.js";
import YTDlpWrapModule from "yt-dlp-wrap-plus";
// Default import is the class under CJS interop but a `{ default }` wrapper under
// Node ESM; normalize (value + type) so it works regardless of how it's loaded.
type YTDlpWrapCtor = typeof YTDlpWrapModule extends { default: infer D }
  ? D
  : typeof YTDlpWrapModule;
const YTDlpWrap = (
  typeof YTDlpWrapModule === "function"
    ? YTDlpWrapModule
    : (YTDlpWrapModule as unknown as { default: YTDlpWrapCtor }).default
) as YTDlpWrapCtor;
import { builder } from "../builder.js";
import type { PubSubSessionPayload } from "../pubsub.js";
import { pubsub, TOPIC_YOUTUBE_DL_PROGRESS } from "../pubsub.js";
import type { YouTubeDlProgressShape } from "../types/download.js";

const YouTubeDlDownloadOptions = builder.inputType("YouTubeDlDownloadOptions", {
  fields: (t) => ({
    filename: t.string({
      required: false,
      description: "Name of file to save as.",
    }),
    overwrite: t.boolean({
      defaultValue: false,
      description: "Whether to overwrite if a file already exists.",
    }),
  }),
});

function publishDownloadProgress(
  sessionId: string,
  current: number,
  total: number,
  speed: string | null = null,
  eta: string | null = null,
): Promise<void> {
  console.log(
    `Download progress of ${sessionId}: ${current} / ${total} @ ${speed} ETA: ${eta}`,
  );
  return pubsub.publish(TOPIC_YOUTUBE_DL_PROGRESS, {
    sessionId,
    data: {
      type: "progress",
      __typename: "YouTubeDlProgressValue",
      current,
      total,
      speed,
      eta,
    },
  } as PubSubSessionPayload<YouTubeDlProgressShape>);
}

function publishDownloadSuccess(sessionId: string): Promise<void> {
  console.log(`Download success: ${sessionId}`);
  return pubsub.publish(TOPIC_YOUTUBE_DL_PROGRESS, {
    sessionId,
    data: { type: "done", __typename: "YouTubeDlProgressDone" },
  } as PubSubSessionPayload<YouTubeDlProgressShape>);
}

function publishDownloadMessage(
  sessionId: string,
  message: string,
): Promise<void> {
  console.log(`Download message: ${sessionId}, ${message}`);
  return pubsub.publish(TOPIC_YOUTUBE_DL_PROGRESS, {
    sessionId,
    data: { type: "message", message, __typename: "YouTubeDlProgressMessage" },
  } as PubSubSessionPayload<YouTubeDlProgressShape>);
}

function publishDownloadFail(sessionId: string, error: unknown): Promise<void> {
  console.error(`Download failed: ${sessionId}`, error);
  return pubsub.publish(TOPIC_YOUTUBE_DL_PROGRESS, {
    sessionId,
    data: {
      type: "error",
      message: `${error}`,
      __typename: "YouTubeDlProgressError",
    },
  } as PubSubSessionPayload<YouTubeDlProgressShape>);
}

function downloadFormat(url: string) {
  return url.includes("nicovideo") ? "best" : "bestaudio";
}

async function getVideoInfo(
  client: InstanceType<YTDlpWrapCtor>,
  url: string,
): Promise<Record<string, unknown>> {
  const info = await client.getVideoInfo([
    "-f",
    downloadFormat(url),
    "--",
    url,
  ]);
  if (Array.isArray(info)) {
    throw new Error("Playlist download is not supported yet");
  }
  if (!info || typeof info !== "object") {
    throw new Error("Could not read video metadata.");
  }
  return info;
}

function extractAudio(
  client: InstanceType<YTDlpWrapCtor>,
  url: string,
  filename: string,
  output: string,
  sessionId?: string | null,
) {
  return new Promise<void>((resolve, reject) => {
    const stream = client.exec([
      "--extract-audio",
      "--audio-format",
      "mp3",
      "--audio-quality",
      "128K",
      "-f",
      downloadFormat(url),
      "--embed-thumbnail",
      "--add-metadata",
      "--no-playlist",
      "--no-overwrites",
      "-o",
      output.replaceAll("%", "%%"),
      "--",
      url,
    ]);
    if (sessionId) {
      // yt-dlp logs intermediate extensions as well as the final MP3.
      const stagingStem = output.slice(0, -".mp3".length);
      const filenameStem = filename.slice(0, -".mp3".length);
      stream.on("progress", (progress) => {
        publishDownloadProgress(
          sessionId,
          progress.percent ?? 0,
          100,
          progress.currentSpeed,
          progress.eta,
        );
      });
      stream.on("ytDlpEvent", (event, data) => {
        const message = data.trim().replaceAll(stagingStem, () => filenameStem);
        publishDownloadMessage(sessionId, `[${event}] ${message}`);
      });
    }
    stream.once("error", reject);
    stream.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`yt-dlp exited with status ${code ?? "unknown"}.`));
    });
  });
}

builder.mutationField("youtubeDlDownloadAudio", (t) =>
  t.string({
    nullable: true,
    authScopes: { admin: true },
    description: "Download audio via yt-dlp.",
    args: {
      url: t.arg.string(),
      options: t.arg({ type: YouTubeDlDownloadOptions }),
      sessionId: t.arg.string({ required: false, defaultValue: null }),
    },
    resolve: async (_root, { url, options, sessionId }) => {
      try {
        const client = new YTDlpWrap(YTDLP_PATH);
        let sourceName: unknown = options.filename;
        if (!sourceName) {
          const info = await getVideoInfo(client, url);
          sourceName = info.filename ?? info._filename;
        }
        if (typeof sourceName !== "string" || !sourceName) {
          throw new Error("Could not determine output filename.");
        }
        const filename = swapExt(sourceName, "mp3");
        await saveMusicDownload(
          MUSIC_FILES_PATH,
          filename,
          options.overwrite,
          (output) => extractAudio(client, url, filename, output, sessionId),
        );
        if (sessionId) await publishDownloadSuccess(sessionId);
        return filename;
      } catch (error) {
        if (sessionId) await publishDownloadFail(sessionId, error);
        throw error;
      }
    },
  }),
);

builder.queryField("youtubeDlGetInfo", (t) =>
  t.field({
    type: "JSONObject",
    authScopes: { admin: true },
    args: { url: t.arg.string() },
    resolve: (_root, { url }) => getVideoInfo(new YTDlpWrap(YTDLP_PATH), url),
  }),
);
