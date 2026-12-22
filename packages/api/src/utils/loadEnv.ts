import { resolve } from "node:path";
import { config } from "dotenv";

export function loadEnvFile(path: string, { override = false } = {}) {
  // dotenv 18 otherwise inherits parser and precedence settings from DOTENV_*.
  const { error } = config({
    path,
    override,
    encoding: "utf8",
    fast: false,
    quiet: true,
    debug: false,
  });
  if (error && error.code !== "ENOENT") throw error;
}

export function loadMigrationEnv(packageRoot: string) {
  loadEnvFile(resolve(packageRoot, "../../.env"));
  loadEnvFile(resolve(packageRoot, ".env"), { override: true });
}
