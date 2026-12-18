import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

// Digests of the upstream release archives, not checksums fetched at build time.
const pack = {
  tag: "v0.15.2",
  "aarch64-apple-darwin":
    "c8a41df50f9ae19ebc4eb61bbfcfc4669259c84c254bbcd815824ea229dfcb5a",
  "aarch64-unknown-linux-musl":
    "67add01f837e0f1596606dd03aa7ff923dbc66abc2504ae2b480c31d6702307a",
  "x86_64-apple-darwin":
    "f04cf7e055c6aba1b25ceca082db4469d553e8a58adb1491b3c7b86394dcc721",
  "x86_64-pc-windows-msvc":
    "654ec99ea00e815f9558d470ea1170e83f5e76c95cdc87ea7aef499e38099947",
  "x86_64-unknown-linux-musl":
    "2de6f571dc0dcaa5e141930310b2ac63be16d93712f74897c110399a16203adf",
};
const bindgen = {
  tag: "0.2.130",
  "aarch64-apple-darwin":
    "b90ddb9357f584b1af897d58ad77e4cce2b48fc17e2a967bc249a87f72809444",
  "aarch64-unknown-linux-musl":
    "99ffc93ce80081b91632e2b539b782821a8f3439ab0fddc645287462b2f55d3d",
  "x86_64-apple-darwin":
    "eb209c115b7cb95832423c1aa3f4d06d6c53f63ef74fc4b6fb79ef0b2eea5f10",
  "x86_64-pc-windows-msvc":
    "844d23f1b56097549b936dd2e0d561fadebc1e8c9e985d5068b6b919654104ad",
  "x86_64-unknown-linux-musl":
    "9687f3bb551b9f66f37ed32a40d7913a00f7962db653054e56857bc306c3227f",
};

const target = {
  "darwin-arm64": "aarch64-apple-darwin",
  "darwin-x64": "x86_64-apple-darwin",
  "linux-arm64": "aarch64-unknown-linux-musl",
  "linux-x64": "x86_64-unknown-linux-musl",
  "win32-x64": "x86_64-pc-windows-msvc",
  // wasm-bindgen publishes only x64 binaries for Windows.
  "win32-arm64": "x86_64-pc-windows-msvc",
}[`${process.platform}-${process.arch}`];
if (!target) {
  throw new Error(
    `Unsupported WASM build host: ${process.platform}-${process.arch}`,
  );
}

process.chdir(path.resolve(import.meta.dirname, ".."));
const prepare = process.argv.includes("--prepare");
if (!prepare) {
  // wasm-pack runs cargo metadata before forwarding --locked to cargo build.
  // Prevent that earlier command from creating or updating the lockfile.
  execFileSync("cargo", ["fetch", "--locked"], { stdio: "inherit" });
}

const cache = path.resolve("target/wasm-tools");
mkdirSync(cache, { recursive: true });
const bin = mkdtempSync(path.join(cache, "bin-"));

async function unpack(repo, tag, asset, digest, files) {
  const archive = path.join(cache, `${digest}.tar.gz`);
  const cached = existsSync(archive);
  let bytes;
  if (cached) {
    bytes = readFileSync(archive);
  } else {
    const url = `https://github.com/${repo}/releases/download/${tag}/${asset}.tar.gz`;
    const response = await fetch(url, { signal: AbortSignal.timeout(90_000) });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (createHash("sha256").update(bytes).digest("hex") !== digest) {
    throw new Error(
      `SHA-256 mismatch for ${asset}; check the release and ${archive}`,
    );
  }
  if (!cached) {
    const tmp = path.join(bin, `${digest}.tmp`);
    writeFileSync(tmp, bytes);
    renameSync(tmp, archive);
  }
  execFileSync(
    "tar",
    ["-xzf", "-", "-C", bin, "--strip-components=1", ...files],
    {
      input: bytes,
    },
  );
}

const exe = process.platform === "win32" ? ".exe" : "";
try {
  for (const [name, pin] of [
    ["wasm-pack", pack],
    ["wasm-bindgen", bindgen],
  ]) {
    const asset = `${name}-${pin.tag}-${target}`;
    await unpack(`wasm-bindgen/${name}`, pin.tag, asset, pin[target], [
      `${asset}/${name}${exe}`,
    ]);
  }
  // Binaryen's portable Node release avoids a different system wasm-opt per host.
  await unpack(
    "WebAssembly/binaryen",
    "version_130",
    "binaryen-version_130-node",
    "2581456ca8fa2f0e6512d17c8dce34ce8f133211d427afe0bec242ceff73ab77",
    ["binaryen-version_130/wasm-opt.js", "binaryen-version_130/wasm-opt.wasm"],
  );
  if (!prepare) {
    execFileSync(
      path.join(bin, `wasm-pack${exe}`),
      [
        "build",
        "--mode",
        "no-install",
        "--no-opt",
        "--target",
        "web",
        "--out-dir",
        "pkg",
        "--out-name",
        "glyph_renderer",
        "--",
        "--locked",
      ],
      {
        env: {
          ...process.env,
          PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        },
        stdio: "inherit",
      },
    );
    const optimizer = path.join(bin, "wasm-opt.cjs");
    renameSync(path.join(bin, "wasm-opt.js"), optimizer);
    const wasm = "pkg/glyph_renderer_bg.wasm";
    execFileSync(process.execPath, [optimizer, wasm, "-O", "-o", wasm], {
      stdio: "inherit",
    });
  }
} finally {
  rmSync(bin, { recursive: true, force: true });
}
