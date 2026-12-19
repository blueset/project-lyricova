import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Resvg } from "@resvg/resvg-js";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LyricovaPublicApiController } from "./LyricovaPublicController.js";

const findFirst = vi.hoisted(() => vi.fn());
vi.mock("../drizzle/client.js", () => ({
  db: { query: { Entries: { findFirst } } },
}));

describe("GET /api/og/:entryId", () => {
  let server: Server;
  let url: string;

  beforeAll(async () => {
    const app = express();
    app.use("/api", new LyricovaPublicApiController().router);
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/og/1`;
  });

  afterAll(() => {
    server.close();
  });

  async function preview(text: string, title = "", producersName = "") {
    findFirst.mockResolvedValueOnce({
      title,
      producersName,
      verses: [{ isMain: true, language: "en", text }],
      tagOfEntries: [],
    });
    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    const png = Buffer.from(await response.arrayBuffer());
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 675]);

    // Decode the actual response using resvg's embedded PNG support.
    return new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675">
        <image width="1200" height="675" href="data:image/png;base64,${png.toString("base64")}"/>
      </svg>`,
      { font: { loadSystemFonts: false } },
    ).render().pixels;
  }

  function region(
    pixels: Buffer,
    left: number,
    top: number,
    right: number,
    bottom: number,
  ) {
    const rows = [];
    for (let y = top; y < bottom; y++) {
      rows.push(pixels.subarray((y * 1200 + left) * 4, (y * 1200 + right) * 4));
    }
    return Buffer.concat(rows);
  }

  it("hangs quotes next to the verse and preserves line spacing on overflow", async () => {
    const short = await preview("Morning\nEvening");
    const long = await preview(
      "“Morning\nEvening" + "\nAnother line".repeat(8),
    );
    const verse = (pixels: Buffer) => region(pixels, 75, 75, 1125, 205);
    const quote = (pixels: Buffer) => region(pixels, 45, 75, 75, 140);
    expect(verse(long).equals(verse(short))).toBe(true);
    expect(quote(long).equals(quote(short))).toBe(false);
  });

  it("keeps long credits between the logo and the right margin", async () => {
    const empty = await preview("Day");
    const full = await preview("Day", "Title ".repeat(40), "Artist".repeat(40));
    const changed = (left: number, right: number) =>
      !region(full, left, 525, right, 605).equals(
        region(empty, left, 525, right, 605),
      );
    expect(changed(0, 340)).toBe(false);
    expect(changed(350, 1125)).toBe(true);
    expect(changed(1130, 1200)).toBe(false);
  });

  it("renders distinct Hangul glyphs even in an English entry", async () => {
    const first = await preview("Day 가");
    const second = await preview("Day 나");
    expect(first.equals(second)).toBe(false);
  });
});
