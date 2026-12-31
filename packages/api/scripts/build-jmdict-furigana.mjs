// Rebuilds src/utils/furigana/jmdictFurigana.json from a JmdictFurigana release.
// To update: change the release and digest below, then run
//   npm run furigana:dictionary -w @lyricova/api
//
// Each line is `text reading reading…`. A reading has one part per kanji,
// joined by `.`; a part that covers several kanji starts with their count, so
// `一昨日前 3おととい.まえ` reads 一昨日 as a unit.
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { kanaToHira } from "../src/utils/kanaUtils.ts";

const release = "2.3.1+2026-12-25";
const sha256 =
  "c687d3e6a4fedcdf0e11c47e5be5aa6e5413fe517b0bb483365cec661055e887";

const response = await fetch(
  `https://github.com/Doublevil/JmdictFurigana/releases/download/${encodeURIComponent(release)}/JmdictFurigana.json`,
);
if (!response.ok) throw new Error(`Download failed: ${response.status}`);
const body = Buffer.from(await response.arrayBuffer());
const digest = createHash("sha256").update(body).digest("hex");
if (digest !== sha256) throw new Error(`Unexpected SHA-256: ${digest}`);

const entries = JSON.parse(body.toString("utf8").replace(/^\ufeff/, ""));
/** text → reading → encoded split → number of entries using it */
const texts = new Map();

function count(parts) {
  const text = parts.map(({ ruby }) => ruby).join("");
  const readings = parts.map(({ rt }) => kanaToHira(rt.normalize("NFKC")));
  const reading = readings.join("");
  if (!/^\p{sc=Han}+$/u.test(text) || !/^[ぁ-ゖー]+$/u.test(reading)) return;

  const split = parts
    .map(({ ruby }, i) => {
      const { length } = [...ruby];
      return `${length > 1 ? length : ""}${readings[i]}`;
    })
    .join(".");
  const byReading = texts.get(text) ?? new Map();
  const splits = byReading.get(reading) ?? new Map();
  splits.set(split, (splits.get(split) ?? 0) + 1);
  texts.set(text, byReading.set(reading, splits));
}

// Count each run of kanji on its own, so 行方 is also learned from 行方知れず.
for (const { furigana } of entries) {
  let run = [];
  for (const part of furigana) {
    if (part.rt) {
      run.push(part);
    } else {
      if (run.length) count(run);
      run = [];
    }
  }
  if (run.length) count(run);
}

const mostUsed = (splits) =>
  [...splits].reduce((best, next) => (next[1] > best[1] ? next : best))[0];
const lines = [...texts]
  .sort(([a], [b]) => (a < b ? -1 : 1))
  .map(([text, readings]) =>
    [text, ...[...readings.values()].map(mostUsed)].join(" "),
  );

await writeFile(
  new URL("../src/utils/furigana/jmdictFurigana.json", import.meta.url),
  `[\n${lines.map((line) => JSON.stringify(line)).join(",\n")}\n]\n`,
);
console.log(`${entries.length} entries, ${lines.length} texts`);
