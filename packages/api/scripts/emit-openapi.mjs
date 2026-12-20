#!/usr/bin/env node
import { globSync, writeFileSync } from "node:fs";
import swaggerJsdoc from "swagger-jsdoc";

// Glob no longer sorts matches. Keep the published path and schema order,
// including in the TypeScript generated from this document.
const apis = [
  "src/controller/*.ts",
  "src/models/*.ts",
  "src/graphql/LyricsKitObjects.ts",
  "src/utils/adminOnlyMiddleware.ts",
].flatMap((pattern) => {
  const files = globSync(pattern);
  if (!files.length) throw new Error(`No OpenAPI inputs matched ${pattern}`);
  return files.sort().map((file) => file.replaceAll("\\", "/"));
});

const spec = swaggerJsdoc({
  failOnErrors: true,
  apis,
  definition: {
    openapi: "3.1.1",
    info: { title: "Lyricova API", version: "1.0.0" },
    servers: [
      {
        url: "https://lyricova.1a23.studio/api",
        description: "Lyricova production server",
      },
      {
        url: "https://jukebox.1a23.studio/api",
        description: "Lyricova Jukebox production server",
      },
    ],
    components: {
      securitySchemes: {
        sessionCookie: {
          type: "apiKey",
          in: "cookie",
          name: "__Secure-lyricova.session_token",
          description:
            "Better Auth database session cookie. Development uses the same name without the __Secure- prefix.",
        },
      },
    },
    tags: [
      {
        name: "Artists",
        description: "Operations related to artist entities and their metadata",
      },
      {
        name: "Entries",
        description:
          "Operations related to blog entries with verses and metadata",
      },
      {
        name: "Fonts",
        description:
          "Delivery of whitelisted raw-OTF glyph fonts for browser-side glyph shaping consumers",
      },
      {
        name: "Songs",
        description: "Operations related to song entities and their metadata",
      },
      {
        name: "Lyricova admin API",
        description:
          "Administrative operations for managing Lyricova blog data",
      },
      {
        name: "Lyricova public API",
        description: "General queries for Lyricova blog data",
      },
      {
        name: "Music Files",
        description:
          "Operations for managing music files in Jukebox, including metadata, cover art, and lyrics",
      },
      {
        name: "Playlists",
        description: "Operations related to playlists",
      },
      {
        name: "Tags",
        description: "Operations related to tags",
      },
    ],
  },
});

const schemas = Object.keys(spec.components?.schemas ?? {}).length;
const paths = Object.keys(spec.paths ?? {}).length;
if (!schemas || !paths) {
  throw new Error("OpenAPI document is missing schemas or paths");
}
writeFileSync("openapi.json", JSON.stringify(spec, null, 2));
console.log(`wrote openapi.json — ${schemas} schemas, ${paths} paths`);
