import { once } from "node:events";
import express from "express";
import {
  assertInputObjectType,
  assertScalarType,
  coerceInputLiteral,
  coerceInputValue,
  parseConstValue,
} from "graphql";
import { afterAll, expect, it, onTestFinished, vi } from "vitest";
import { WebSocket } from "ws";
import { pool } from "../drizzle/client.js";
import { applyApollo } from "./index.js";
import { buildPothosSchema } from "./pothos/schema.js";

vi.mock("../utils/secret.js", () => ({
  DB_URI: "mysql://127.0.0.1:1/fixture",
  MUSIC_FILES_PATH: "/unused/",
  YTDLP_PATH: "yt-dlp",
}));
vi.mock("../auth/config.js", () => ({
  authConfig: { trustedOrigins: ["http://localhost:8081"] },
}));
vi.mock("../auth/session.js", () => ({ resolveRequestAuth: async () => null }));
vi.mock("../utils/posthog.js", () => ({ postHog: undefined }));

const schema = buildPothosSchema();
afterAll(() => pool.end());

async function start() {
  const { httpServer, stop } = await applyApollo(express(), schema);
  onTestFinished(stop);
  httpServer.listen(0, "127.0.0.1");
  await once(httpServer, "listening");
  const address = httpServer.address();
  if (!address || typeof address === "string") throw new Error("No TCP port");
  return { httpServer, stop, host: `127.0.0.1:${address.port}` };
}

it("keeps nested entry defaults and millisecond timestamps for variables and literals", () => {
  const entry = assertInputObjectType(schema.getType("EntryInput"));
  const timestamp = assertScalarType(schema.getType("Timestamp"));
  const input = coerceInputValue(
    {
      title: "Example",
      creationDate: 0,
      pulses: [{ creationDate: 1700000000123 }],
      verses: [{ text: "Example", language: "en" }],
    },
    entry,
  );
  expect(input).toMatchObject({
    creationDate: new Date(0),
    pulses: [{ creationDate: new Date(1700000000123) }],
    verses: [{ isMain: false, isOriginal: false, typingSequence: [] }],
  });
  const date = coerceInputLiteral(parseConstValue("-501"), timestamp);
  expect(date).toEqual(new Date(-501));
  expect(timestamp.coerceOutputValue(date)).toBe(-501);
  expect(coerceInputValue("1970-01-01T00:00:00.123Z", timestamp)).toEqual(
    new Date(123),
  );
});

it("rejects invalid timestamp variables before dispatching a mutation", async () => {
  const { host } = await start();
  for (const lastPlayed of [true, "not a date", 1e20]) {
    const response = await fetch(`http://${host}/graphql`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query: `mutation Update($lastPlayed: Timestamp) {
          updateMusicFileStats(fileId: 1, playCount: 2, lastPlayed: $lastPlayed) { id }
        }`,
        variables: { lastPlayed },
      }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      errors: [
        {
          message: expect.stringContaining("Timestamp"),
          extensions: { code: "BAD_USER_INPUT" },
        },
      ],
    });
  }
});

it("drains connected subscription clients as well as the HTTP listener", async () => {
  const { httpServer, stop, host } = await start();
  const socket = new WebSocket(`ws://${host}/graphql`, "graphql-transport-ws", {
    origin: "http://localhost:8081",
  });
  try {
    await once(socket, "open");
    socket.send(JSON.stringify({ type: "connection_init" }));
    const [ack] = await once(socket, "message");
    expect(JSON.parse(String(ack))).toMatchObject({ type: "connection_ack" });
    const closed = once(socket, "close");
    await Promise.all([stop(), stop()]);
    expect((await closed)[0]).toBe(1001);
    expect(httpServer.listening).toBe(false);
  } finally {
    socket.terminate();
  }
});
