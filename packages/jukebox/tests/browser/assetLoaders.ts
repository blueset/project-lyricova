import express from "express";
import { FontsController } from "../../../api/src/controller/FontsController";
import { SubsetCache } from "../../../api/src/fonts/subsetCache";
export { loadGlyphWasm } from "../../src/app/api/glyph-renderer/wasm/wasmFile";

export function testFonts(cacheDir: string) {
  const app = express();
  app.use(express.json());
  app.use(new FontsController(new SubsetCache(cacheDir)).router);
  return app;
}
