import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";

const loggerUrl = new URL("./logger.ts", import.meta.url).href;

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "lyricova-logger-"));
  onTestFinished(() => rmSync(cwd, { recursive: true }));
  return cwd;
}

function writeAudit(cwd: string, directory?: string) {
  // Exit immediately after the flush, without giving Node extra time to write.
  const output = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `
        const { default: logger, closeLogger } = await import(process.argv[1]);
        for (let i = 0; i < 1500; i++) {
          logger.info("Authentication event", {
            event: "/sign-out",
            userAgent: "TestAgent",
            index: i,
          });
        }
        await closeLogger("SIGTERM");
        process.exit();
      `,
      loggerUrl,
    ],
    {
      cwd,
      env: { ...process.env, NODE_ENV: "production", AUDIT_LOG_DIR: directory },
      encoding: "utf8",
      timeout: 5000,
    },
  );
  expect(output).toBe("");
}

it("writes every queued audit record before the API exits", () => {
  const cwd = fixture();
  writeAudit(cwd);
  const records = readFileSync(join(cwd, "debug.log"), "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(records.pop()).toMatchObject({
    message: "API shutdown",
    signal: "SIGTERM",
  });
  expect(records.map((record) => record.index)).toEqual(
    Array.from({ length: 1500 }, (_, i) => i),
  );
});

it("creates private audit storage and appends across API replacements", () => {
  const cwd = fixture();
  const directory = join(cwd, "audit");
  writeAudit(cwd, directory);
  const log = join(directory, "debug.log");
  const first = readFileSync(log, "utf8");
  writeAudit(fixture(), directory);
  const combined = readFileSync(log, "utf8");
  expect(combined.startsWith(first)).toBe(true);
  expect(combined.match(/Authentication event/g)).toHaveLength(3000);
  expect(combined.match(/API shutdown/g)).toHaveLength(2);
  expect(readdirSync(cwd)).toEqual(["audit"]);
  expect(readdirSync(directory)).toEqual(["debug.log"]);
  if (process.platform !== "win32") {
    expect(statSync(directory).mode & 0o777).toBe(0o700);
    expect(statSync(log).mode & 0o777).toBe(0o600);
  }
  truncateSync(log, 10 * 1024 * 1024);
  writeAudit(fixture(), directory);
  const rotated = join(directory, "debug1.log");
  expect(readFileSync(rotated, "utf8")).toContain("API shutdown");
  if (process.platform !== "win32") {
    expect(statSync(rotated).mode & 0o777).toBe(0o600);
  }
});

it("fails on startup rather than falling back to the working directory", () => {
  const cwd = fixture();
  const directory = join(cwd, "audit");
  mkdirSync(directory);
  // Deny writes even when the test runner is root.
  const result = spawnSync(
    process.execPath,
    [
      "--permission",
      "--allow-fs-read=*",
      "--input-type=module",
      "--eval",
      "await import(process.argv[1])",
      loggerUrl,
    ],
    {
      cwd,
      env: { ...process.env, NODE_ENV: "production", AUDIT_LOG_DIR: directory },
      encoding: "utf8",
      timeout: 5000,
    },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(`AUDIT_LOG_DIR=${directory}`);
  expect(readdirSync(cwd)).toEqual(["audit"]);
});
