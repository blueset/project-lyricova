import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMysqlPool } from "./mysqlPool.js";

describe("MySQL server public key", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("keeps URI TLS and pool settings without a key file", async () => {
    vi.stubEnv("MYSQL_SERVER_PUBLIC_KEY_FILE", undefined);
    const ssl = encodeURIComponent(
      JSON.stringify({ rejectUnauthorized: true }),
    );
    const pool = createMysqlPool(
      `mysql://localhost/lyricova?ssl=${ssl}&connectionLimit=3`,
    );
    try {
      expect(pool.pool.config).toMatchObject({
        connectionLimit: 3,
        connectionConfig: {
          ssl: { rejectUnauthorized: true },
          allowPublicKeyRetrieval: false,
        },
      });
    } finally {
      await pool.end();
    }
  });

  it("fails before connecting if a configured pin is missing or invalid", ({
    onTestFinished,
  }) => {
    const dir = mkdtempSync(join(tmpdir(), "lyricova-mysql-"));
    onTestFinished(() => rmSync(dir, { recursive: true }));
    const file = join(dir, "public_key.pem");
    vi.stubEnv("MYSQL_SERVER_PUBLIC_KEY_FILE", file);
    const connect = () =>
      createMysqlPool("mysql://localhost/lyricova?ssl=false");
    expect(connect).toThrow(/ENOENT/);
    const { publicKey } = generateKeyPairSync("ed25519");
    for (const pem of [
      "",
      "-----BEGIN PUBLIC KEY-----\ninvalid\n-----END PUBLIC KEY-----",
      publicKey.export({ type: "spki", format: "pem" }),
    ]) {
      writeFileSync(file, pem);
      expect(connect).toThrow(/MYSQL_SERVER_PUBLIC_KEY_FILE/);
    }
  });
});
