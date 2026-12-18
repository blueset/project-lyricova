import { describe, expect, it } from "vitest";
import {
  isFreshSession,
  sessionCreatedAtForStorage,
} from "./freshSessionPolicy.js";

describe("fresh session policy", () => {
  const now = new Date("2026-07-11T12:00:00Z").getTime();

  it("accepts sessions no older than ten minutes", () => {
    expect(isFreshSession(new Date(now - 10 * 60 * 1000), now)).toBe(true);
  });

  it("keeps a just-created session fresh in a whole-second MySQL column", () => {
    const signIn = now + 750;
    const createdAt = sessionCreatedAtForStorage(new Date(signIn));
    const stored = new Date(Math.round(createdAt.getTime() / 1000) * 1000);
    expect(isFreshSession(stored, signIn)).toBe(true);
    expect(isFreshSession(stored, signIn + 10 * 60 * 1000)).toBe(false);
  });

  it("rejects stale, future, and invalid timestamps", () => {
    expect(isFreshSession(new Date(now - 10 * 60 * 1000 - 1), now)).toBe(false);
    expect(isFreshSession(new Date(now + 1), now)).toBe(false);
    expect(isFreshSession("invalid", now)).toBe(false);
  });
});
