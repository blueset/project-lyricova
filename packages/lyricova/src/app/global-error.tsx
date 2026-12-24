"use client"; // Error boundaries must be Client Components

import { withPostHog } from "@lyricova/components/utils/telemetry";
import NextError from "next/error";
import { useEffect } from "react";

export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    withPostHog((posthog) => posthog.captureException(error));
  }, [error]);

  return (
    // global-error must include html and body tags
    <html lang="en">
      <body>
        {error.name === "ChunkLoadError" ? (
          <main
            style={{
              margin: "15vh auto",
              maxWidth: "32rem",
              padding: "1rem",
              fontFamily: "system-ui, sans-serif",
            }}
          >
            <h1>This page couldn’t load</h1>
            <p>Check your connection and reload to get the latest version.</p>
            <button
              type="button"
              style={{ font: "inherit", padding: "0.5rem 1rem" }}
              onClick={() => window.location.reload()}
            >
              Reload page
            </button>
          </main>
        ) : (
          <NextError statusCode={0} />
        )}
      </body>
    </html>
  );
}
