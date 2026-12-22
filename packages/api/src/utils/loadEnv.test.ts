import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { loadEnvFile, loadMigrationEnv } from "./loadEnv.js";

afterEach(() => vi.unstubAllEnvs());

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "lyricova-env-"));
  onTestFinished(() => rmSync(root, { recursive: true }));
  const api = join(root, "packages", "api");
  mkdirSync(api, { recursive: true });
  return { root, api };
}

it("keeps injected values and UTF-8 defaults despite dotenv CLI settings", () => {
  const { api } = fixture();
  const file = join(api, ".env");
  writeFileSync(file, 'DB_URI=file\nMUSIC_FILES_PATH="音楽 #1"\n');
  vi.stubEnv("DB_URI", "injected");
  vi.stubEnv("MUSIC_FILES_PATH", undefined);
  vi.stubEnv("DOTENV_OVERRIDE", "true");
  vi.stubEnv("DOTENV_ENCODING", "utf16le");

  loadEnvFile(file);
  expect(process.env.DB_URI).toBe("injected");
  expect(process.env.MUSIC_FILES_PATH).toBe("音楽 #1");
});

it("uses root defaults for migrations but lets the API file override them and the shell", () => {
  const { root, api } = fixture();
  vi.stubEnv("DOTENV_CONFIG_OVERRIDE", "1");
  vi.stubEnv("DB_URI", "injected");
  vi.stubEnv("MYSQL_SERVER_PUBLIC_KEY_FILE", undefined);
  writeFileSync(
    join(root, ".env"),
    "DB_URI=root\nMYSQL_SERVER_PUBLIC_KEY_FILE=root.pem\n",
  );
  loadMigrationEnv(api);
  expect(process.env.DB_URI).toBe("injected");
  expect(process.env.MYSQL_SERVER_PUBLIC_KEY_FILE).toBe("root.pem");

  writeFileSync(
    join(api, ".env"),
    "DB_URI=local\nMYSQL_SERVER_PUBLIC_KEY_FILE=local.pem\n",
  );
  loadMigrationEnv(api);
  expect(process.env.DB_URI).toBe("local");
  expect(process.env.MYSQL_SERVER_PUBLIC_KEY_FILE).toBe("local.pem");
});

it("allows missing files but surfaces other read errors", () => {
  const { api } = fixture();
  const file = join(api, ".env");
  loadEnvFile(file);
  writeFileSync(file, "");
  expect(() => loadEnvFile(join(file, "nested"))).toThrow();
});
