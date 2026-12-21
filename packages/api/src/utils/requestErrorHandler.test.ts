import { once } from "node:events";
import express from "express";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { createRequestErrorHandler } from "./requestErrorHandler.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function start() {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const app = express();
  app.use(express.json());
  app.get("/fixture", (_req, res, next) => {
    res.type("text/plain");
    next(Object.assign(new Error("fixture detail"), { statusCode: 503 }));
  });
  app.use(await createRequestErrorHandler());
  const server = app.listen(0, "127.0.0.1");
  onTestFinished(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No TCP port");
  return `http://127.0.0.1:${address.port}/fixture`;
}

it("keeps the JSON error envelope and status without returning parser details", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const response = await fetch(await start(), {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: "invalid fixture JSON",
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: { message: "Bad Request" } });
  expect(console.error).toHaveBeenCalledExactlyOnceWith(
    "HTTP 400:",
    "Bad Request",
  );
});

it("only returns public status messages when the environment is unset", async () => {
  vi.stubEnv("NODE_ENV", undefined);
  const url = await start();
  for (const accept of ["application/json", "text/plain", "text/html"]) {
    const response = await fetch(url, { headers: { accept } });
    expect(response.status).toBe(503);
    expect(response.headers.get("content-type")).toContain(accept);
    if (accept === "application/json") {
      expect(await response.json()).toEqual({
        error: { message: "Service Unavailable" },
      });
    } else {
      expect(await response.text()).toBe("Service Unavailable");
    }
  }
  expect(console.error).toHaveBeenCalledWith(
    "HTTP 503:",
    expect.stringContaining("fixture detail"),
  );
});

it("retains detailed diagnostics in explicit development mode", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const response = await fetch(await start(), {
    headers: { Accept: "application/json" },
  });
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    error: { message: "fixture detail", stack: expect.any(String) },
  });
});
