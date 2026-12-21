import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import pin from "../src/scalar-browser.json" with { type: "json" };

// The standalone build needs none of the Vue package's dependency tree.
const npm = process.env.npm_execpath;
if (!npm) throw new Error("Run npm run scalar:prepare -w @lyricova/api");
const build = resolve(import.meta.dirname, "../build");
mkdirSync(build, { recursive: true });
const temp = mkdtempSync(join(build, ".scalar-"));
try {
  execFileSync(
    process.execPath,
    [
      npm,
      "pack",
      `@scalar/api-reference@${pin.version}`,
      "--ignore-scripts",
      "--prefer-offline",
      "--workspaces=false",
      "--loglevel=error",
      "--pack-destination",
      temp,
    ],
    { stdio: "inherit" },
  );
  const archive = readFileSync(
    join(temp, `scalar-api-reference-${pin.version}.tgz`),
  );
  if (`sha512-${hash("sha512", archive, "base64")}` !== pin.integrity) {
    throw new Error(
      `Integrity mismatch for @scalar/api-reference@${pin.version}`,
    );
  }

  const files = [
    "package/dist/browser/standalone.js",
    "package/LICENSE",
    "package/THIRD_PARTY_NOTICES",
  ];
  execFileSync("tar", ["-xzf", "-", "-C", temp, ...files], { input: archive });
  const output = join(build, "scalar", pin.version);
  mkdirSync(output, { recursive: true });
  for (const file of files) {
    renameSync(join(temp, file), join(output, basename(file)));
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
