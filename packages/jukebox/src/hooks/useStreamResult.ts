import { fetchEventData } from "fetch-sse";
import { useCallback, useEffect, useRef, useState } from "react";

export function useStreamResult() {
  const active = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const cancel = useCallback(() => active.current?.abort(), []);
  useEffect(() => cancel, [cancel]);

  const run = useCallback(
    async <T>(
      url: string,
      data: Record<string, unknown>,
      readMessage: (message: Record<string, unknown>) => T | undefined,
    ): Promise<T | undefined> => {
      active.current?.abort();
      const controller = new AbortController();
      active.current = controller;
      setLoading(true);
      let result: T | undefined;
      try {
        await fetchEventData(url, {
          method: "POST",
          data,
          signal: controller.signal,
          onMessage(event) {
            if (!event?.data || controller.signal.aborted) return;
            const message: Record<string, unknown> = JSON.parse(event.data);
            if (
              !message ||
              typeof message !== "object" ||
              Array.isArray(message)
            ) {
              throw new Error("Invalid stream message.");
            }
            if (message.type === "error" || message.error != null) {
              throw new Error(String(message.error || "Stream failed."));
            }
            const value = readMessage(message);
            if (value !== undefined) result = value;
          },
          onError(error: unknown) {
            // fetch-sse otherwise resolves even on HTTP or parsing errors.
            throw error;
          },
        });
        if (controller.signal.aborted) return;
        if (result === undefined) {
          throw new Error("Stream ended without a result.");
        }
        return result;
      } catch (error) {
        if (controller.signal.aborted) return;
        controller.abort();
        throw error;
      } finally {
        if (active.current === controller) {
          active.current = null;
          setLoading(false);
        }
      }
    },
    [],
  );

  return { run, loading, cancel };
}
