import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import compression from "compression";
import express, { type RequestHandler } from "express";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import { LLMController } from "./LLMController.js";

vi.mock("../utils/secret.js", () => ({ OPENAI_MODEL: "gpt-4o" }));
vi.mock("../utils/adminOnlyMiddleware.js", () => ({
  adminOnlyMiddleware: ((_req, _res, next) => next()) satisfies RequestHandler,
}));

// Only the test client uses real HTTP. The SDKs see a closed set of fixtures.
const localFetch = globalThis.fetch;
const provider = vi.fn<typeof fetch>();
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(compression());
  app.use(express.json());
  app.use("/api/llm", new LLMController().router);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/llm`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  vi.stubEnv("AZURE_RESOURCE_NAME", "fixture");
  vi.stubEnv("AZURE_API_KEY", "test-azure");
  vi.stubEnv("OPENROUTER_API_KEY", "test-router");
  vi.stubGlobal("fetch", provider.mockReset());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function post(path: string, body: object, signal?: AbortSignal) {
  return localFetch(`${baseUrl}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

function sse(...events: object[]) {
  return new Response(
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") +
      "data: [DONE]\n\n",
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

function azureStream(
  text: string,
  lastEvent: object | null = {
    type: "response.completed",
    response: { usage: { input_tokens: 10, output_tokens: 5 } },
  },
) {
  const item = { type: "message", id: "msg_1" };
  return sse(
    { type: "response.output_item.added", output_index: 0, item },
    { type: "response.output_text.delta", item_id: item.id, delta: text },
    { type: "response.output_item.done", output_index: 0, item },
    ...(lastEvent ? [lastEvent] : []),
  );
}

async function readEvents(response: Response) {
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(body).toMatch(/^: streaming started\n\n/);
  return body
    .split("\n\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)));
}

const lyrics = { original: "one\ntwo", translation: "1\n2" };
const mapping = { text: "世界", furigana: "せかい" };
const segmented = {
  ...mapping,
  segmentedText: "世,界",
  segmentedFurigana: "せ,かい",
};

it("streams OpenRouter reasoning and text before returning the aligned lines", async () => {
  const model = "example/model";
  const first = '```json\n[{"original":"one","aligned":"[1]"},';
  const second = '{"original":"two","aligned":"2"}]\n```';
  provider.mockResolvedValueOnce(
    sse(
      { choices: [{ delta: { reasoning: "step" } }] },
      { choices: [{ delta: { content: first } }] },
      { choices: [{ delta: { content: second }, finish_reason: "stop" }] },
    ),
  );
  const response = await post("translation-alignment", { ...lyrics, model });
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  expect(response.headers.get("cache-control")).toBe("no-cache");
  expect(response.headers.get("x-accel-buffering")).toBe("no");
  expect(await readEvents(response)).toEqual([
    { reasoning: "step" },
    { chunk: first },
    { chunk: second },
    { aligned: "[1]\n2" },
  ]);
  const [url, init] = provider.mock.calls[0];
  expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
  const body = JSON.parse(String(init?.body));
  expect(body).toMatchObject({ model, stream: true });
  expect(body.messages[0].role).toBe("system");
  expect(JSON.parse(body.messages.at(-1).content)).toEqual({
    original: ["one", "two"],
    translation: ["1", "2"],
  });
});

it.each([
  ['[{"aligned":"1"}]', "Expected 2 aligned lines, received 1."],
  ['[{"aligned":"1"},{"original":"two"}]', "Invalid alignment at line 2."],
  ['[{"aligned":"1\\n2"},{"aligned":""}]', "Invalid alignment at line 1."],
])(
  "does not apply a malformed alignment after a normal stop: %s",
  async (text, error) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    provider.mockResolvedValueOnce(azureStream(text));
    const response = await post("translation-alignment", lyrics);
    expect(await readEvents(response)).toEqual([{ chunk: text }, { error }]);
  },
);

it("sends the default deployment to Azure and returns validated furigana", async () => {
  const text = JSON.stringify([segmented]);
  provider.mockResolvedValueOnce(azureStream(text));
  const response = await post("furigana-mapping", { mappings: [mapping] });
  expect(await readEvents(response)).toEqual([
    { chunk: text },
    { mappings: "世,界;せ,かい" },
  ]);
  const [url, init] = provider.mock.calls[0];
  expect(url).toBe(
    "https://fixture.openai.azure.com/openai/v1/responses?api-version=2025-03-01-preview",
  );
  expect(JSON.parse(String(init?.body))).toMatchObject({
    model: "gpt-4o",
    stream: true,
  });
});

it.each([
  ["partial", "No valid JSON array found in response"],
  ["[]", "Expected 1 mappings, received 0."],
  [
    JSON.stringify([{ ...segmented, segmentedText: "世,中" }]),
    "Invalid mapping returned for 世界.",
  ],
])("does not apply invalid furigana output: %s", async (text, error) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  provider.mockResolvedValueOnce(azureStream(text));
  const response = await post("furigana-mapping", { mappings: [mapping] });
  expect(await readEvents(response)).toEqual([{ chunk: text }, { error }]);
});

it.each([
  {
    event: {
      type: "error",
      code: null,
      message: "generation failed",
      sequence_number: 4,
    },
    error: "generation failed",
  },
  {
    event: {
      type: "response.failed",
      response: { error: null },
      sequence_number: 4,
    },
    error: "LLM provider failed to complete the response.",
  },
])(
  "does not apply parseable output after $event.type",
  async ({ event, error }) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const text = '[{"original":"one","aligned":"1"}]';
    provider.mockResolvedValueOnce(azureStream(text, event));
    const response = await post("translation-alignment", lyrics);
    expect(await readEvents(response)).toEqual([{ chunk: text }, { error }]);
  },
);

it("does not apply valid furigana if Azure never sent response.completed", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const text = JSON.stringify([segmented]);
  provider.mockResolvedValueOnce(azureStream(text, null));
  const response = await post("furigana-mapping", { mappings: [mapping] });
  expect(await readEvents(response)).toEqual([
    { chunk: text },
    { error: "LLM provider failed to complete the response." },
  ]);
});

it.each([null, "error", "length", "content_filter"])(
  "does not apply an OpenRouter alignment with finish_reason %s",
  async (finishReason) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const text = '[{"original":"one","aligned":"1"}]';
    provider.mockResolvedValueOnce(
      sse({
        choices: [{ delta: { content: text }, finish_reason: finishReason }],
      }),
    );
    const response = await post("translation-alignment", {
      ...lyrics,
      model: "openai/o4-mini",
    });
    expect(await readEvents(response)).toEqual([
      { chunk: text },
      { error: "LLM provider failed to complete the response." },
    ]);
  },
);

it("keeps a pending stream alive after the POST body ends and cancels it on disconnect", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  provider.mockImplementationOnce(
    (_url, init) =>
      new Promise<Response>((_, reject) => {
        const signal = init?.signal;
        if (!signal) throw new Error("Missing provider abort signal");
        signal.throwIfAborted();
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      }),
  );
  const client = new AbortController();
  const response = await post("translation-alignment", lyrics, client.signal);
  const signal = provider.mock.calls[0][1]?.signal;
  expect(signal?.aborted).toBe(false);
  vi.advanceTimersByTime(1000);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let received = "";
  while (!received.includes(": heartbeat\n\n")) {
    const { value, done } = await reader.read();
    if (done) throw new Error("Stream ended before heartbeat");
    received += decoder.decode(value, { stream: true });
  }
  expect(received).toBe(": streaming started\n\n: heartbeat\n\n");
  const aborted = once(signal!, "abort");
  client.abort();
  await aborted;
  expect(vi.getTimerCount()).toBe(0);
});
