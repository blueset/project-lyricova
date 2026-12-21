import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  cleanPublicMaps,
  processSourceMaps,
  sourceMapsEnabled,
} from "./posthog-sourcemaps.mjs";

// Only the decision to emit browser maps belongs in the Turbo cache key.
const env = {
  ...process.env,
  POSTHOG_SOURCEMAPS: sourceMapsEnabled ? "1" : "0",
};
delete env.POSTHOG_API_KEY;
delete env.HOG_PERSONAL_API_KEY;

const turbo = fileURLToPath(import.meta.resolve("turbo"));
const result = spawnSync(process.execPath, [turbo, "run", "build"], {
  env,
  stdio: "inherit",
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

// Turbo restores over existing outputs, including maps from a prior dry run.
if (sourceMapsEnabled) processSourceMaps();
else cleanPublicMaps();
