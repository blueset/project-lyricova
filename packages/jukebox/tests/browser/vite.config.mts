import path from "node:path";
import react from "@vitejs/plugin-react";
import {
  defineConfig,
  isRunnableDevEnvironment,
  type Plugin,
  type ViteDevServer,
} from "vite";
import type * as assetLoaders from "./assetLoaders.ts";

// Let Vite resolve the API's .js imports to TypeScript sources. The native
// config loader runs in Node, and browser CI doesn't build the API first.
function loadAssets(server: ViteDevServer) {
  const { ssr } = server.environments;
  if (!isRunnableDevEnvironment(ssr)) {
    throw new Error("The fixture requires Vite's in-process SSR environment.");
  }
  return ssr.runner.import<typeof assetLoaders>(
    path.resolve(import.meta.dirname, "assetLoaders.ts"),
  );
}

function testFontDeliveryPlugin(): Plugin {
  return {
    name: "lyricova-test-font-delivery",
    async configureServer(server) {
      const { testFonts } = await loadAssets(server);
      server.middlewares.use(
        "/test-fonts",
        testFonts(path.join(server.config.cacheDir, "test-font-subsets")),
      );
    },
  };
}

/**
 * Mirrors the Next.js `/api/glyph-renderer/wasm` route (see
 * `src/app/api/glyph-renderer/wasm/route.ts`) as Vite dev-server middleware,
 * so the browser fixture can fetch and stream-instantiate the *built*
 * `@lyricova/glyph-renderer` WASM binary (`pkg/glyph_renderer_bg.wasm`)
 * without a Next.js server running and without copying/embedding the binary.
 *
 * The bytes are read straight from the already-built package via
 * `loadGlyphWasm()`; the fixture's `initGlyphRuntime({ wasmUrl: "/test-wasm" })`
 * hands the `application/wasm` response to wasm-bindgen, exactly like
 * production. Requires the package to be built first
 * (`npm run build -w @lyricova/glyph-renderer`).
 */
function testWasmDeliveryPlugin(): Plugin {
  return {
    name: "lyricova-test-wasm-delivery",
    async configureServer(server) {
      const { loadGlyphWasm } = await loadAssets(server);
      server.middlewares.use(async (req, res, next) => {
        if (!req.url) return next();
        const url = new URL(req.url, "http://localhost");
        if (url.pathname !== "/test-wasm") return next();

        let loaded;
        try {
          loaded = await loadGlyphWasm();
        } catch (error) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              error: `Glyph renderer WASM unavailable: ${String(error)}`,
            }),
          );
          return;
        }

        const ifNoneMatch = req.headers["if-none-match"];
        if (ifNoneMatch && ifNoneMatch === loaded.etag) {
          // Mirror the Next.js route's conditional revalidation: an unchanged
          // binary revalidates to 304 instead of resending the bytes.
          res.statusCode = 304;
          res.setHeader("ETag", loaded.etag);
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          res.end();
          return;
        }

        res.setHeader("Content-Type", "application/wasm");
        res.setHeader("Content-Length", String(loaded.bytes.byteLength));
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        res.setHeader("ETag", loaded.etag);
        res.end(loaded.bytes);
      });
    },
  };
}

export default defineConfig({
  define: { "process.browser": "false", "process.env": "{}" },
  root: path.resolve(import.meta.dirname, "fixture"),
  resolve: {
    alias: {
      // Mirrors the "@/*" -> "./src/*" mapping in tsconfig.json so the fixture
      // can import the real production glyph modules exactly as the app does.
      "@": path.resolve(import.meta.dirname, "../../src"),
    },
  },
  plugins: [react(), testFontDeliveryPlugin(), testWasmDeliveryPlugin()],
  // Pre-crawl the fixture HTML entries at server start so Vite bundles every
  // dependency (React, the glyph modules, the WASM glue) up front. Without this
  // a cold start can discover a new dependency mid-session and force a full
  // page reload — which, under many parallel Playwright workers, occasionally
  // races the harness's `window.__glyph` install. Pre-optimizing removes that
  // reload race and keeps the suite non-flaky.
  optimizeDeps: {
    entries: ["index.html", "glyph.html", "editor.html"],
  },
  server: {
    port: 4173,
    strictPort: true,
    warmup: {
      clientFiles: [
        "./src/main.tsx",
        "./src/glyphMain.tsx",
        "./src/editorMain.tsx",
      ],
    },
    fs: {
      // Allow serving the fixture's own package plus the sibling
      // `@lyricova/glyph-renderer` package (its `pkg/` WASM + `build/` JS).
      allow: [path.resolve(import.meta.dirname, "../../..")],
    },
  },
});
