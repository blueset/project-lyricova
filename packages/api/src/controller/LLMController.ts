import { Router } from "express";
import type { Request, Response } from "express";
import { adminOnlyMiddleware } from "../utils/adminOnlyMiddleware.js";
import { OPENAI_MODEL } from "../utils/secret.js";
import {
  getFuriganaMappingLLMPrompt,
  getTranslationAlignmentLLMPrompt,
  type FuriganaMappingPromptInput,
  type LLMPrompt,
} from "../utils/llmPrompt.js";
import { streamText } from "ai";
import { createAzure } from "@ai-sdk/azure";
import { openrouter } from "@openrouter/ai-sdk-provider";

interface FuriganaMappingResult extends FuriganaMappingPromptInput {
  segmentedText: string;
  segmentedFurigana: string;
}

function getErrorMessage(error: unknown, seen = new Set<unknown>()): string {
  if (typeof error === "string") return error;
  if (error instanceof Error && error.message) return error.message;
  if (!error || typeof error !== "object" || seen.has(error)) {
    return String(error);
  }

  seen.add(error);
  const value = error as Record<string, unknown>;
  if (value.error) return getErrorMessage(value.error, seen);
  if (typeof value.message === "string") return value.message;
  if (typeof value.responseBody === "string") {
    try {
      return getErrorMessage(JSON.parse(value.responseBody), seen);
    } catch {
      return value.responseBody;
    }
  }

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function extractJsonArray(response: string): unknown[] {
  let currentPos = 0;
  while (currentPos < response.length) {
    try {
      const arrayStart = response.indexOf("[", currentPos);
      if (arrayStart === -1) break;

      let bracketCount = 1;
      let pos = arrayStart + 1;
      let inString = false;
      let escaped = false;

      while (bracketCount > 0 && pos < response.length) {
        const char = response[pos];
        if (escaped) {
          escaped = false;
        } else if (char === "\\") {
          escaped = true;
        } else if (char === '"') {
          inString = !inString;
        } else if (!inString && char === "[") {
          bracketCount++;
        } else if (!inString && char === "]") {
          bracketCount--;
        }
        pos++;
      }

      if (bracketCount === 0) {
        const parsed = JSON.parse(response.substring(arrayStart, pos));
        if (Array.isArray(parsed)) return parsed;
      }
      currentPos = arrayStart + 1;
    } catch {
      currentPos++;
    }
  }
  throw new Error("No valid JSON array found in response");
}

async function streamLLMResponse(
  res: Response,
  prompt: LLMPrompt,
  modelName: string,
  formatResult: (parsed: unknown[]) => Record<string, unknown>,
) {
  if (res.destroyed) return;

  const abortController = new AbortController();
  const { signal } = abortController;
  let heartbeat: ReturnType<typeof setInterval> | undefined;

  // The POST request can close as soon as its body is read, before any output.
  res.once("close", () => {
    if (!res.writableEnded) {
      clearInterval(heartbeat);
      abortController.abort();
    }
  });

  const send = (event: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
    res.flush();
  };
  const fail = (error: unknown) => {
    abortController.abort();
    const event = { error: getErrorMessage(error) };
    if (!res.headersSent) {
      res.status(500).json(event);
    } else if (!res.writableEnded) {
      send(event);
      res.end();
    }
  };

  try {
    const result = streamText({
      model: modelName.includes("/")
        ? openrouter(modelName)
        : createAzure({ apiVersion: "2025-03-01-preview" })(modelName),
      ...prompt,
      abortSignal: signal,
      onError: ({ error }) => {
        if (!signal.aborted) {
          console.error("LLM provider error:", getErrorMessage(error));
        }
      },
    });

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    res.write(": streaming started\n\n");
    res.flush();

    heartbeat = setInterval(() => {
      res.write(": heartbeat\n\n");
      res.flush();
    }, 1000);

    for await (const chunk of result.stream) {
      if (signal.aborted) return;
      if (chunk.type === "text-delta") {
        send({ chunk: chunk.text });
      } else if (chunk.type === "reasoning-delta") {
        send({ reasoning: chunk.text });
      } else if (chunk.type === "error") {
        return fail(chunk.error);
      }
    }

    const { finishReason, text } = await result.finalStep;
    if (signal.aborted) return;
    // Both Azure ("interrupted") and OpenRouter ("other") can return valid
    // JSON without confirming that the stream completed.
    if (finishReason !== "stop") {
      throw new Error("LLM provider failed to complete the response.");
    }
    send(formatResult(extractJsonArray(text)));
    res.end();
  } catch (error) {
    if (signal.aborted) return;
    console.error("Error during LLM streaming:", getErrorMessage(error));
    fail(error);
  } finally {
    clearInterval(heartbeat);
  }
}

export class LLMController {
  public router: Router;

  constructor() {
    this.router = Router();
    this.router.post(
      "/translation-alignment",
      adminOnlyMiddleware,
      this.translationAlignment,
    );
    this.router.post(
      "/furigana-mapping",
      adminOnlyMiddleware,
      this.furiganaMapping,
    );
  }

  private async translationAlignment(req: Request, res: Response) {
    const { original, translation, model } = req.body;
    if (!original || !translation) {
      return res
        .status(400)
        .json({ error: "Original and translation are required." });
    }

    const effectiveModel = model || OPENAI_MODEL || "gpt-4o";
    await streamLLMResponse(
      res,
      getTranslationAlignmentLLMPrompt(original, translation),
      effectiveModel,
      (parsedResponse) => ({
        aligned: (
          parsedResponse as {
            original: string;
            aligned: string;
          }[]
        )
          .map((item) => item.aligned)
          .join("\n"),
      }),
    );
  }

  private async furiganaMapping(req: Request, res: Response) {
    const { mappings, model } = req.body as {
      mappings?: FuriganaMappingPromptInput[];
      model?: string;
    };
    if (
      !Array.isArray(mappings) ||
      mappings.length === 0 ||
      mappings.some(
        (mapping) =>
          !mapping ||
          typeof mapping.text !== "string" ||
          !mapping.text ||
          typeof mapping.furigana !== "string" ||
          !mapping.furigana,
      )
    ) {
      res.status(400).json({ error: "Valid furigana mappings are required." });
      return;
    }

    const effectiveModel = model || OPENAI_MODEL || "gpt-4o";
    await streamLLMResponse(
      res,
      getFuriganaMappingLLMPrompt(mappings),
      effectiveModel,
      (parsedResponse) => {
        if (parsedResponse.length !== mappings.length) {
          throw new Error(
            `Expected ${mappings.length} mappings, received ${parsedResponse.length}.`,
          );
        }

        const results = parsedResponse as FuriganaMappingResult[];
        results.forEach((result, index) => {
          const input = mappings[index];
          if (
            result.text !== input.text ||
            result.furigana !== input.furigana ||
            typeof result.segmentedText !== "string" ||
            typeof result.segmentedFurigana !== "string" ||
            result.segmentedText.replaceAll(",", "") !== input.text ||
            result.segmentedFurigana.replaceAll(",", "") !== input.furigana ||
            result.segmentedText.split(",").length !==
              result.segmentedFurigana.split(",").length
          ) {
            throw new Error(`Invalid mapping returned for ${input.text}.`);
          }
        });

        return {
          mappings: results
            .map(
              ({ segmentedText, segmentedFurigana }) =>
                `${segmentedText};${segmentedFurigana}`,
            )
            .join("\n"),
        };
      },
    );
  }
}
