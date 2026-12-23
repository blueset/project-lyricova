import { afterEach, expect, it, vi } from "vitest";
import { translationAlignment } from "./translationAlignment.js";

const config = vi.hoisted(() => ({
  OPENAI_BASE_URL: "https://fixture.invalid/v1",
  OPENAI_API_KEY: "test-key",
  OPENAI_MODEL: "gpt-4o",
}));
vi.mock("./secret.js", () => config);

afterEach(() => vi.unstubAllGlobals());

function respondWith(
  text: string,
  baseURL = "https://fixture.invalid/v1",
  incompleteReason?: string,
) {
  config.OPENAI_BASE_URL = baseURL;
  const provider = vi.fn<typeof fetch>().mockResolvedValueOnce(
    Response.json({
      id: "resp_1",
      created_at: 1,
      model: config.OPENAI_MODEL,
      status: incompleteReason ? "incomplete" : "completed",
      incomplete_details: incompleteReason
        ? { reason: incompleteReason }
        : null,
      output: [
        {
          type: "message",
          role: "assistant",
          id: "msg_1",
          content: [{ type: "output_text", text, annotations: [] }],
        },
      ],
      usage: { input_tokens: 10, output_tokens: 5 },
    }),
  );
  vi.stubGlobal("fetch", provider);
  return provider;
}

it.each([
  ["https://fixture.invalid/v1", "https://fixture.invalid/v1/responses"],
  [
    "https://fixture.openai.azure.com/openai",
    "https://fixture.openai.azure.com/openai/v1/responses?api-version=2024-10-01-preview",
  ],
  [
    "https://fixture.openai.azure.com/openai/v1/",
    "https://fixture.openai.azure.com/openai/v1/responses",
  ],
])(
  "aligns translations through the configured Responses endpoint %s",
  async (baseURL, endpoint) => {
    const provider = respondWith(
      '[{"aligned":"one"},{"aligned":""},{"aligned":"two"}]',
      baseURL,
    );
    await expect(translationAlignment("1\n\n2", "one\ntwo")).resolves.toBe(
      "one\n\ntwo",
    );
    const [url, init] = provider.mock.calls[0];
    expect(url).toBe(endpoint);
    const request = JSON.parse(String(init?.body));
    expect(request).toMatchObject({ model: "gpt-4o", max_output_tokens: 4096 });
    expect(request.input[0].role).toBe("system");
    expect(JSON.parse(request.input.at(-1).content[0].text)).toEqual({
      original: ["1", "", "2"],
      translation: ["one", "two"],
    });
  },
);

it("rejects non-array alignment output", async () => {
  respondWith('{"aligned":"one"}');
  await expect(translationAlignment("1", "one")).rejects.toThrow(
    "Invalid response format",
  );
});

it.each([
  ["max_output_tokens", "https://fixture.invalid/v1"],
  ["content_filter", "https://fixture.openai.azure.com/openai"],
])("rejects parseable but incomplete output after %s", async (reason, url) => {
  respondWith('[{"aligned":"one"}]', url, reason);
  await expect(translationAlignment("1", "one")).rejects.toThrow(
    "LLM provider failed to complete the response.",
  );
});

it("rejects an alignment missing the original's blank line", async () => {
  respondWith('[{"aligned":"one"},{"aligned":"two"}]');
  await expect(translationAlignment("1\n\n2", "one\ntwo")).rejects.toThrow(
    "Expected 3 aligned lines, received 2.",
  );
});
