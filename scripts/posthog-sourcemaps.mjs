import { spawnSync } from "node:child_process";
import { existsSync, globSync, unlinkSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(import.meta.dirname, "..");
const targets = {
  api: {
    directory: resolve(root, "packages/api/dist"),
    releaseName: "lyricova-api",
  },
  blog: {
    directory: resolve(root, "packages/lyricova/.next"),
    releaseName: "lyricova-blog",
  },
  jukebox: {
    directory: resolve(root, "packages/jukebox/.next"),
    releaseName: "lyricova-jukebox",
  },
};

const apiKey = (
  process.env.HOG_PERSONAL_API_KEY || process.env.POSTHOG_API_KEY
)?.trim();
const projectId = (
  process.env.HOG_PROJECT_ID || process.env.POSTHOG_ENV_ID
)?.trim();
const version = process.env.SOURCE_COMMIT?.trim();

function readFlag(name) {
  const value = process.env[name]?.trim().toLowerCase();
  if (!value) return undefined;
  if (["1", "true", "yes", "on"].includes(value)) return true;
  if (["0", "false", "no", "off"].includes(value)) return false;
  throw new Error(`[posthog] Set ${name} to 1 or 0.`);
}

export const sourceMapsEnabled =
  readFlag("POSTHOG_SOURCEMAPS") ??
  (process.env.CI === "true" && Boolean(apiKey && projectId));
const dryRun = sourceMapsEnabled && readFlag("HOG_DRY_RUN");

// Fail before emitting public maps or starting an unversioned upload.
if (sourceMapsEnabled && !dryRun) {
  if (readFlag("POSTHOG_CLI_DRY_RUN")) {
    throw new Error(
      "[posthog] Use HOG_DRY_RUN=1 instead of POSTHOG_CLI_DRY_RUN. Refusing to upload.",
    );
  }
  if (!apiKey || !projectId) {
    throw new Error(
      "[posthog] POSTHOG_API_KEY and POSTHOG_ENV_ID are required for sourcemap upload.",
    );
  }
  if (!version && !existsSync(resolve(root, ".git"))) {
    throw new Error("[posthog] Set SOURCE_COMMIT when building outside Git.");
  }
}

export function cleanPublicMaps(names = Object.keys(targets)) {
  // Turbopack also emits unreferenced maps (e.g. the nomodule polyfill).
  // hog only removes maps paired with a script or stylesheet.
  for (const name of names) {
    if (name === "api") continue;
    const { directory } = targets[name];
    for (const file of globSync("static/**/*.map", { cwd: directory })) {
      unlinkSync(resolve(directory, file));
    }
  }
}

export function processSourceMaps(names = []) {
  const selected = names.length ? [...new Set(names)] : Object.keys(targets);
  for (const name of selected) {
    if (!Object.hasOwn(targets, name)) {
      throw new Error(
        `[posthog] Unknown target "${name}". Expected one of: ${Object.keys(targets).join(", ")}.`,
      );
    }
  }

  if (!sourceMapsEnabled) {
    console.log(
      "[posthog] Skipping sourcemap processing (set POSTHOG_SOURCEMAPS=1 to enable it).",
    );
    return;
  }

  // Next emits server maps even when browser maps are missing.
  for (const name of selected) {
    const pattern = name === "api" ? "**/*.js.map" : "static/**/*.js.map";
    if (!globSync(pattern, { cwd: targets[name].directory }).length) {
      throw new Error(
        `[posthog] No ${pattern} for ${name}. Rebuild with POSTHOG_SOURCEMAPS=1.`,
      );
    }
  }

  for (const name of selected) processTarget(name);
  if (!dryRun) cleanPublicMaps(selected);
}

function processTarget(name) {
  const { directory, releaseName } = targets[name];
  // hog prepends JS before a shebang, which breaks the lyricova-admin bin.
  const input =
    name === "api"
      ? globSync("**/*.js", { cwd: directory, exclude: ["admin/index.js"] })
          .map((path) => resolve(directory, path))
          .join("\n")
      : undefined;
  const args = [
    fileURLToPath(import.meta.resolve("hog/bin/hog.cjs")),
    "error-tracking",
    "process",
    name === "api" ? "-" : directory,
    "--kind",
    "js",
    // Keep the release on each symbol set, not in the cached app's runtime.
    "--release-mode",
    "symbol-set",
    "--release-name",
    releaseName,
    dryRun ? "--dry-run" : "--delete-after",
    "-o",
    "json",
  ];
  if (version) args.push("--release-version", version);

  console.log(`[posthog] Processing ${releaseName} sourcemaps.`);
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    env: {
      ...process.env,
      HOG_PERSONAL_API_KEY: dryRun ? undefined : apiKey,
      HOG_PROJECT_ID: projectId,
      HOG_DRY_RUN: undefined,
      HOG_NO_TELEMETRY: "1",
      HOG_NO_UPDATE_CHECK: "1",
      POSTHOG_API_KEY: undefined,
      TURBO_TOKEN: undefined,
    },
    encoding: "utf8",
    input,
    stdio: ["pipe", "pipe", "inherit"],
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);

  const report = JSON.parse(result.stdout);
  for (const warning of report.warnings) console.warn(`[posthog] ${warning}`);
  const expected = name === "api" ? directory : resolve(directory, "static");
  if (
    !report.symbolSets.some(({ path }) =>
      resolve(root, path).startsWith(expected + sep),
    )
  ) {
    throw new Error(`[posthog] No symbol sets for ${expected}.`);
  }
  if (
    !dryRun &&
    (!report.release?.id ||
      report.release.name !== releaseName ||
      (version && report.release.version !== version) ||
      report.symbolSets.some(
        ({ status }) => !["uploaded", "already_present"].includes(status),
      ))
  ) {
    throw new Error(
      `[posthog] Incomplete sourcemap upload for ${releaseName}.`,
    );
  }
  console.log(
    `[posthog] ${releaseName}: ${report.symbolSets.length} symbol sets, ${report.skipped.length} skipped${dryRun ? " (dry run)" : ""}.`,
  );
}

if (import.meta.main) processSourceMaps(process.argv.slice(2));
