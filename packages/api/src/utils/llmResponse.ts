import type { FinishReason } from "ai";

export function getCompletedText(result: {
  finishReason: FinishReason;
  text: string;
}): string {
  // A truncated or interrupted response can still contain valid JSON.
  if (result.finishReason !== "stop") {
    throw new Error("LLM provider failed to complete the response.");
  }
  return result.text;
}

export function formatTranslationAlignment(
  original: string,
  response: unknown,
): string {
  if (!Array.isArray(response)) {
    throw new Error("Invalid response format: expected an array.");
  }
  // The editor assigns translations by line index, including blank lines.
  const expected = original.split("\n").length;
  if (response.length !== expected) {
    throw new Error(
      `Expected ${expected} aligned lines, received ${response.length}.`,
    );
  }
  return response
    .map((item: unknown, index) => {
      if (
        !item ||
        typeof item !== "object" ||
        !("aligned" in item) ||
        typeof item.aligned !== "string" ||
        /[\r\n]/.test(item.aligned)
      ) {
        throw new Error(`Invalid alignment at line ${index + 1}.`);
      }
      return item.aligned;
    })
    .join("\n");
}
