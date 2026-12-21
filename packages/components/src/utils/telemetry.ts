import type { PostHog } from "posthog-js";

declare const process: { env: Record<string, string | undefined> };

const TRUTHY = ["1", "true", "yes", "on"];
const FALSY = ["0", "false", "no", "off"];

/**
 * Analytics (PostHog, Clarity) events are only sent from production builds so
 * that local development and other non-production environments never pollute
 * the analytics backends.
 *
 * Set `NEXT_PUBLIC_TELEMETRY_ENABLED=1` to force telemetry on (e.g. to verify
 * an integration locally), or `NEXT_PUBLIC_TELEMETRY_ENABLED=0` to force it off
 * in production.
 */
export function isTelemetryEnabled(): boolean {
  const override = process.env.NEXT_PUBLIC_TELEMETRY_ENABLED?.toLowerCase();
  if (override) {
    if (TRUTHY.includes(override)) return true;
    if (FALSY.includes(override)) return false;
  }
  return process.env.NODE_ENV === "production";
}

let client: Promise<PostHog | undefined> | undefined;

export function loadPostHog(
  key = process.env.NEXT_PUBLIC_POSTHOG_KEY,
  host = process.env.NEXT_PUBLIC_POSTHOG_HOST,
) {
  if (typeof window === "undefined" || !isTelemetryEnabled()) return;
  if (!client && key) {
    client = import("posthog-js")
      .then(({ default: posthog }) => {
        // The global error boundary can load the same singleton before the layout.
        if (!posthog.__loaded) {
          posthog.init(key, {
            api_host: host || "https://us.i.posthog.com",
            ui_host: "https://us.posthog.com",
            debug: process.env.NODE_ENV === "development",
            capture_pageview: { path: true, search: true },
            capture_pageleave: true,
            disable_capture_url_hashes: true,
          });
        }
        return posthog;
      })
      .catch((error: unknown) => {
        client = undefined;
        console.error("Failed to initialize PostHog:", error);
        return undefined;
      });
  }
  return client;
}

export function withPostHog(action: (posthog: PostHog) => void) {
  void loadPostHog()
    ?.then((posthog) => {
      if (posthog && !posthog.has_opted_out_capturing()) action(posthog);
    })
    .catch((error: unknown) => {
      console.error("PostHog event failed:", error);
    });
}

export function resetPostHog() {
  // reset() also clears consent. Never erase an opted-out visitor's choice.
  withPostHog((posthog) => posthog.reset());
}
