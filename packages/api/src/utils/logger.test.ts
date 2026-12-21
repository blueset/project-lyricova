import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";

it("writes every queued audit record before the API exits", () => {
  const cwd = mkdtempSync(join(tmpdir(), "lyricova-logger-"));
  onTestFinished(() => rmSync(cwd, { recursive: true }));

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
      new URL("./logger.ts", import.meta.url).href,
    ],
    {
      cwd,
      env: { ...process.env, NODE_ENV: "production" },
      encoding: "utf8",
      timeout: 5000,
    },
  );

  expect(output).toBe("");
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
