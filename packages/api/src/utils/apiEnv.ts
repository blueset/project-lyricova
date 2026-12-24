import { existsSync } from "node:fs";
import { loadEnvFile } from "./loadEnv.js";

// Load API settings before Winston opens its file, without changing migration precedence.
export const ENVIRONMENT = process.env.NODE_ENV;
export const hasEnvFile = existsSync(".env");
loadEnvFile(hasEnvFile ? ".env" : ".env.example");
