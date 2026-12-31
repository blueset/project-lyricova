import assert from "node:assert/strict";
import { createRequire } from "node:module";
import "better-auth";
import "drizzle-orm";
import "drizzle-orm/mysql2/migrator";
import "mysql2/promise";
import Segment from "novel-segment";
import { hash } from "@node-rs/argon2";
import { hashPassword, verifyPassword } from "./dist/auth/password.js";
import { findRubyRuns } from "./dist/utils/transliterate.js";
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";

const segment = new Segment();
segment.useDefault();
assert.deepEqual(segment.doSegment("荷蘭", { simple: true }), ["荷蘭"]);

// The first word is only in ja-furigana's own dictionary.
const [words] = await findRubyRuns(["灰桜の散る道"]);
assert.deepEqual(
  words.map(({ text, reading }) => [text, reading]),
  [
    ["灰桜", "はいざくら"],
    ["散", "ち"],
    ["道", "みち"],
  ],
);

const fromArgon2 = createRequire(import.meta.resolve("@node-rs/argon2"));
const binding = "@node-rs/argon2-linux-x64-gnu";
assert.equal(
  fromArgon2(`${binding}/package.json`).version,
  fromArgon2("./package.json").version,
);
assert.equal(hash, fromArgon2(binding).hash);
const digest = await hashPassword("fixture");
assert.equal(await verifyPassword({ hash: digest, password: "fixture" }), true);

const png = new Resvg(
  '<svg xmlns="http://www.w3.org/2000/svg" width="3" height="2"><rect width="3" height="2" fill="red"/></svg>',
)
  .render()
  .asPng();
const pixels = await sharp(png).removeAlpha().raw().toBuffer();
assert.equal(pixels.toString("hex"), "ff0000".repeat(6));

createRequire("/app/packages/lyricova/package.json").resolve("next");
console.log("OK - API, migration and Next dependencies resolve");
