import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import express from "express";
import { beforeAll, expect, it, vi } from "vitest";
import { DocsController } from "./DocsController.js";

const config = vi.hoisted(() => ({ ENVIRONMENT: "production" }));
vi.mock("../utils/secret.js", () => config);

const root = new URL("../../", import.meta.url);

beforeAll(() => {
  execFileSync(process.execPath, ["scripts/emit-openapi.mjs"], { cwd: root });
});

it("serves the generated REST contract with the upload's cookie authentication", async () => {
  const app = express();
  app.use("/api", new DocsController().router);
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No TCP port");
    const url = `http://127.0.0.1:${address.port}/api`;
    const response = await fetch(`${url}/swagger.json`);
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    const spec = await response.json();
    expect(spec).toEqual(
      JSON.parse(readFileSync(new URL("openapi.json", root), "utf8")),
    );
    expect(spec).toMatchObject({
      paths: {
        "/files/upload": { post: { security: [{ sessionCookie: [] }] } },
      },
      components: {
        securitySchemes: { sessionCookie: { type: "apiKey", in: "cookie" } },
        responses: { Unauthorized: expect.any(Object) },
        schemas: {
          MusicFile: expect.any(Object),
          LyricsKitLyrics: expect.any(Object),
        },
      },
    });
    const docs = await fetch(`${url}/docs`);
    expect(docs.status).toBe(200);
    const html = await docs.text();
    expect(html).toContain('"/files/upload"');
    const scripts = Array.from(
      html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g),
      (match) => match[1],
    );
    expect(scripts).toEqual([
      expect.stringMatching(
        /^\/api\/docs\/scalar\/\d+\.\d+\.\d+\/standalone\.js$/,
      ),
    ]);
    // A missing asset must not fall through to a successful HTML response.
    const map = await fetch(new URL(`${scripts[0]}.map`, url));
    expect(map.status).toBe(404);
  } finally {
    server.close();
  }
});

it("adds the local server only in development without modifying the artifact", () => {
  const file = new URL("openapi.json", root);
  const original = readFileSync(file, "utf8");
  const spec = JSON.parse(original);
  const local = {
    url: "http://localhost:8083/api",
    description: "Local server",
  };
  expect(spec.servers).not.toContainEqual(local);
  config.ENVIRONMENT = "development";
  expect(new DocsController().swaggerSpec).toEqual({
    ...spec,
    servers: [local, ...spec.servers],
  });
  config.ENVIRONMENT = "production";
  expect(new DocsController().swaggerSpec).toEqual(spec);
  expect(readFileSync(file, "utf8")).toBe(original);
});
