import { readFile, stat } from "node:fs/promises";
import pLimit from "p-limit";
import { swapExt } from "../path.js";
import { parseAnnotations, type AnnotatedLine } from "./learnedFurigana.js";

interface ParsedFile {
  path: string;
  modified: number;
  lines: AnnotatedLine[];
}

/** Lines with furigana in each LRCX file that has some, by its path. */
export type AnnotatedFiles = Map<string, AnnotatedLine[]>;

/**
 * Create a reader for the furigana saved next to music files. It only parses
 * files that changed since the last call, and returns the same map as before
 * when none did.
 */
export function createAnnotationReader() {
  let known = new Map<string, ParsedFile>();
  let annotated: AnnotatedFiles = new Map();

  async function readParsed(path: string): Promise<ParsedFile | null> {
    const info = await stat(path).catch(() => null);
    if (!info) return null;
    const modified = info.mtimeMs;
    const previous = known.get(path);
    if (previous?.modified === modified) return previous;
    try {
      const lines = parseAnnotations(await readFile(path, "utf8"));
      return { path, modified, lines };
    } catch (error) {
      console.error(`Can't read furigana from ${path}:`, error);
      return { path, modified, lines: [] };
    }
  }

  return async (musicFiles: string[]): Promise<AnnotatedFiles> => {
    const paths = new Set(musicFiles.map((file) => swapExt(file, "lrcx")));
    const results = await pLimit(16).map(paths, readParsed);
    const files = results.filter((file) => file !== null);
    if (
      files.length !== known.size ||
      files.some((file) => file !== known.get(file.path))
    ) {
      known = new Map(files.map((file) => [file.path, file]));
      annotated = new Map(
        files.flatMap(({ path, lines }) =>
          lines.length ? [[path, lines]] : [],
        ),
      );
    }
    return annotated;
  };
}
