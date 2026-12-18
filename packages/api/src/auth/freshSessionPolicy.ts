const FRESH_SESSION_AGE_MS = 10 * 60 * 1000;

export function sessionCreatedAtForStorage(createdAt: Date): Date {
  // MySQL rounds DATETIME(0); a sign-in late in the second would look
  // future-dated to the freshness check immediately after authentication.
  return new Date(Math.floor(createdAt.getTime() / 1000) * 1000);
}

export function isFreshSession(
  createdAt: Date | string,
  now = Date.now(),
): boolean {
  const createdAtMs = new Date(createdAt).getTime();
  return (
    Number.isFinite(createdAtMs) &&
    createdAtMs <= now &&
    now - createdAtMs <= FRESH_SESSION_AGE_MS
  );
}
