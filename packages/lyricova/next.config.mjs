import { config as loadRootEnv } from "dotenv";
import {
  PHASE_DEVELOPMENT_SERVER,
  PHASE_PRODUCTION_BUILD,
} from "next/constants.js";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// Load the repo-root .env without overriding this package's local .env values.
const { error } = loadRootEnv({
  path: resolve(dirname(fileURLToPath(import.meta.url)), "../../.env"),
  override: false,
  encoding: "utf8",
  fast: false,
  quiet: true,
  debug: false,
});
if (error && error.code !== "ENOENT") throw error;

const config = {
  // Only emit maps here. The root build processes them after Turbo.
  productionBrowserSourceMaps: ["1", "true"].includes(
    process.env.POSTHOG_SOURCEMAPS,
  ),
  transpilePackages: ["@lyricova/components"],
  async redirects() {
    return [
      {
        source: "/pages/1",
        destination: "/",
        permanent: true,
      },
      {
        source: "/tags/:slug/pages/1",
        destination: "/tags/:slug",
        permanent: true,
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: "http://localhost:8083/api/:path*",
      },
      {
        source: "/graphql",
        destination: "http://localhost:8083/graphql",
      },
      {
        source: "/feed",
        destination: "http://localhost:8083/feed",
      },
      {
        source: "/ingest/static/:path*",
        destination: "https://us-assets.i.posthog.com/static/:path*",
      },
      {
        source: "/ingest/array/:path*",
        destination: "https://us-assets.i.posthog.com/array/:path*",
      },
      {
        source: "/ingest/:path*",
        destination: "https://us.i.posthog.com/:path*",
      },
    ];
  },
  // This is required to support PostHog trailing slash API requests
  skipTrailingSlashRedirect: true,
  experimental: {
    // A catch-all page also matches missing /_next/static files, returning HTML as 200.
    globalNotFound: true,
    proxyTimeout: 3600_000,
  },
};

export default async function nextConfig(phase) {
  if (
    process.env.ANALYZE === "true" &&
    !process.env.TURBOPACK &&
    (phase === PHASE_PRODUCTION_BUILD || phase === PHASE_DEVELOPMENT_SERVER)
  ) {
    const { default: analyzer } = await import("@next/bundle-analyzer");
    return analyzer()(config);
  }
  return config;
}
