import { createPublicKey } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";

// Also imported directly by the migration scripts before the API is built.
export function createMysqlPool(uri: string) {
  const file = process.env.MYSQL_SERVER_PUBLIC_KEY_FILE;
  if (!file) return mysql.createPool(uri);

  const pem = readFileSync(file, "utf8").trim();
  const invalidKey = `MYSQL_SERVER_PUBLIC_KEY_FILE (${file}) must contain a PEM-encoded RSA public key`;
  // createPublicKey also accepts private keys. Reject those and validate the
  // pin now, even if MySQL's authentication cache is warm.
  if (!/^-----BEGIN (?:RSA )?PUBLIC KEY-----/.test(pem)) {
    throw new Error(invalidKey);
  }
  let serverPublicKey;
  try {
    serverPublicKey = createPublicKey(pem);
  } catch (cause) {
    throw new Error(invalidKey, { cause });
  }
  if (serverPublicKey.asymmetricKeyType !== "rsa") {
    throw new Error(invalidKey);
  }

  return mysql.createPool({ uri, serverPublicKey });
}
