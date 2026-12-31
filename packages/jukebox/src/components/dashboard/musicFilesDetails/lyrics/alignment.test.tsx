import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TAGS } from "lyrics-kit/core";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CustomAlign } from "./inlineTagging/CustomAlign";
import { YohaneAlign } from "./inlineTagging/YohaneAlign";
import { useLyricsStore } from "./state/editorState";
import LyricsTools from "./translation/LyricsTools";

vi.mock("@apollo/client/react", () => ({
  useQuery: () => ({ data: { getSiteMeta: '["local"]' } }),
}));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));

beforeEach(() => {
  useLyricsStore.getState().setLrcx("[00:01.00]あ");
  useLyricsStore.getState().parse();
});

afterEach(() => {
  cleanup();
  useLyricsStore.getState().generate();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function bytes(text: string) {
  return Uint8Array.from(new TextEncoder().encode(text));
}

function stream(text: string) {
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const byte of bytes(text)) {
          controller.enqueue(Uint8Array.of(byte));
        }
        controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

const dialogue = "Dialogue: 0,0:00:01.00,0:00:01.50,Default,,0,0,0,,{\\k50}a";

it.each([
  { Button: YohaneAlign, result: dialogue },
  {
    Button: CustomAlign,
    result: {
      alignedTokens: [[["あ", 1, 1.5]]],
      segmentResults: { line_tokens: [["あ"]] },
    },
  },
])(
  "applies $Button.name tags from fragmented multiline events",
  async ({ Button, result }) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      stream(
        '\uFEFFdata: {"type":"progress","status":"準備"}\r\n\r\n' +
          ': heartbeat\n\ndata: {"type":"result",\r\n' +
          `data: "result":${JSON.stringify(result)}}\r\n\r\n`,
      ),
    );
    render(<Button fileId={1} />);
    await userEvent.click(screen.getByRole("button"));
    const apply = await screen.findByRole("button", {
      name: "Apply alignment",
    });
    expect(
      useLyricsStore.getState().lyrics?.lines[0].attachments[TAGS],
    ).toBeUndefined();
    await userEvent.click(apply);
    await waitFor(() => expect(toast.success).toHaveBeenCalledOnce());
    expect(
      useLyricsStore.getState().lyrics?.lines[0].attachments[TAGS]?.values,
    ).toEqual([[1], [1.5]]);
    expect(toast.error).not.toHaveBeenCalled();
  },
);

it.each([
  { Button: YohaneAlign, result: dialogue + "ka" },
  {
    Button: CustomAlign,
    result: {
      alignedTokens: [[["か", 1, 1.5]]],
      segmentResults: { line_tokens: [["か"]] },
    },
  },
])(
  "keeps mismatched $Button.name results out of the editor",
  async ({ Button, result }) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      stream(`data: ${JSON.stringify({ type: "result", result })}\n\n`),
    );
    const original = useLyricsStore.getState().lyrics;
    render(<Button fileId={1} />);
    await userEvent.click(screen.getByRole("button"));
    expect(useLyricsStore.getState().lyrics).toBe(original);
    expect(toast.success).not.toHaveBeenCalled();
  },
);

it.each([
  ["a provider error", 'data: {"type":"error","error":"Unavailable"}\n\n'],
  ["malformed JSON", "data: {\n\n"],
  ["a truncated result", 'data: {"type":"result","result":"incomplete"}\n'],
  ["an invalid result", 'data: {"type":"result","result":"not ASS"}\n\n'],
  [
    "more timing lines than lyrics",
    `data: ${JSON.stringify({ type: "result", result: `${dialogue}\n${dialogue}` })}\n\n`,
  ],
])("leaves tags alone and reports only failure on %s", async (_, body) => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(stream(body));
  const initial = useLyricsStore.getState().lyrics;
  render(<YohaneAlign fileId={1} />);
  const button = screen.getByRole("button");
  await userEvent.click(button);
  await waitFor(() => expect(button).toBeEnabled());
  expect(toast.error).toHaveBeenCalledOnce();
  expect(toast.success).not.toHaveBeenCalled();
  expect(useLyricsStore.getState().lyrics).toBe(initial);
});

async function startTranslation() {
  const user = userEvent.setup();
  render(<LyricsTools />);
  await user.click(screen.getByRole("button", { name: "LLM Alignment" }));
  await user.click(await screen.findByRole("menuitem", { name: "local" }));
}

it("does not commit a translation followed by a stream error", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    stream('data: {"aligned":"new"}\n\ndata: {"error":"failed"}\n\n'),
  );
  await startTranslation();
  expect(toast.error).toHaveBeenCalledOnce();
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("failed"));
  expect(toast.success).not.toHaveBeenCalled();
  expect(useLyricsStore.getState().translations.textareaValue).toBe("");
});

it("shows the HTTP error once without trying to apply missing tags", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ error: "Offline" }, { status: 503 }),
  );
  const initial = useLyricsStore.getState().lrcx;
  render(<YohaneAlign fileId={1} />);
  await userEvent.click(screen.getByRole("button"));
  expect(toast.error).toHaveBeenCalledOnce();
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Offline"));
  expect(toast.success).not.toHaveBeenCalled();
  expect(useLyricsStore.getState().lrcx).toBe(initial);
});

it("preserves edits made while a translation is streaming", async () => {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(readable));
  await startTranslation();
  const writer = writable.getWriter();
  await act(async () => {
    useLyricsStore.getState().translations.setTextareaValue("edited");
    await writer.write(bytes('data: {"aligned":"late"}\n\n'));
    await writer.close();
  });
  expect(useLyricsStore.getState().translations.textareaValue).toBe("edited");
  expect(toast.success).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledOnce();
});

it("discards a buffered result if the editor closes before EOF", async () => {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(readable));
  await startTranslation();
  const writer = writable.getWriter();
  await act(async () => writer.write(bytes('data: {"aligned":"late"}\n\n')));
  cleanup();
  await act(async () => writer.close());
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(useLyricsStore.getState().translations.textareaValue).toBe("");
  expect(toast.success).not.toHaveBeenCalled();
  expect(toast.error).not.toHaveBeenCalled();
});
