import { existsSync, globSync, readdirSync } from "node:fs";
import scalar from "./packages/api/dist/scalar-browser.json" with { type: "json" };

for (const name of [
  "drizzle-kit",
  "esbuild",
  "vite",
  "vitest",
  "jsdom",
  "eslint",
  "sass",
  "@next/bundle-analyzer",
  "webpack-bundle-analyzer",
  "swagger-jsdoc",
  "errorhandler",
  "hog",
  "@posthog/cli",
]) {
  if (existsSync(`node_modules/${name}`)) {
    throw new Error(`Unexpected runtime dependency: ${name}`);
  }
}
for (const name of ["jieba-js", "nodejieba", "opencc", "segment/jieba"]) {
  if (existsSync(`node_modules/segment-dict/dict/${name}`)) {
    throw new Error(`Unused dictionary in image: ${name}`);
  }
}
const maps = globSync("packages/*/.next/static/**/*.map");
if (maps.length) throw new Error(`Public source maps in image: ${maps.length}`);
const reports = globSync("packages/*/.next/{diagnostics/analyze,analyze}");
if (reports.length)
  throw new Error(`Bundle reports in image: ${reports.join(", ")}`);

const required = [
  "packages/api/dist/server.js",
  "packages/api/openapi.json",
  `packages/api/build/scalar/${scalar.version}/standalone.js`,
  "packages/api/src/images/og-cover-bg.png",
  "packages/api/scripts/adopt-drizzle-baseline.mjs",
  "packages/api/scripts/migrate.mjs",
  "packages/api/src/drizzle/mysqlPool.ts",
  "packages/api/src/utils/loadEnv.ts",
  "packages/api/drizzle/migrations/meta/_journal.json",
  "packages/lyricova/.next",
  "packages/jukebox/.next",
  "packages/glyph-renderer/pkg/glyph_renderer_bg.wasm",
  "packages/components/build/index.js",
  "packages/lyrics-kit/build/main/index.js",
];
const missing = required.filter((path) => !existsSync(path));
if (missing.length)
  throw new Error(`Missing from image:\n  ${missing.join("\n  ")}`);

// The API serves fonts from src/, which tsc never copies to dist/.
const fonts = readdirSync("packages/api/src/fonts").filter((file) =>
  /\.(otf|ttf|woff2)$/.test(file),
);
if (!fonts.length)
  throw new Error("No font assets in /app/packages/api/src/fonts");
const sql = globSync("packages/api/drizzle/migrations/*.sql");
if (!sql.length) throw new Error("No migration SQL in image");
console.log(
  `OK - all artifacts present (${fonts.length} font files, ${sql.length} migrations)`,
);
