import { Button } from "@lyricova/components/components/ui/button";
import { ProgressButton } from "@lyricova/components/components/ui/progress-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@lyricova/components/components/ui/dropdown-menu";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@lyricova/components/components/ui/hover-card";
import { CircularProgress } from "@lyricova/components/components/ui/circular-progress";
import { ButtonGroup } from "@lyricova/components/components/ui/button-group";
import { ChevronDownIcon, X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useLyricsStore } from "../state/editorState";
import { useLyricOperation } from "../useLyricOperation";
import { useShallow } from "zustand/shallow";
import { useStreamResult } from "@/hooks/useStreamResult";
import { toast } from "sonner";
import { useQuery } from "@apollo/client/react";
import { graphql } from "@lyricova/components/gql";
import { useAutoScroll } from "./useAutoScroll";
import { estimateJsonArrayLength } from "./estimateJsonArrayLength";

const GET_LLM_MODELS_QUERY = graphql(`
  query GetLLMModels($key: String!, $default: String!) {
    getSiteMeta(key: $key, default: $default)
  }
`);

// Fallback models in case the site meta is empty or invalid
const FALLBACK_LLM_MODELS = [
  "o4-mini",
  "o3-mini",
  "openai/o4-mini",
  "openai/o3-mini",
  "openai/o1-mini",
  "google/gemma-3-27b-it:free",
  "qwen/qwq-32b:free",
  "qwen/qwen2.5-vl-72b-instruct:free",
  "meta-llama/llama-4-maverick:free",
  "meta-llama/llama-4-scout:free",
  "meta-llama/llama-3.3-70b-instruct:free",
];

export default function LyricsTools() {
  const { fixQuotes, setTextareaValue } = useLyricsStore(
    useShallow((state) => ({
      fixQuotes: state.translations.fixQuotes,
      setTextareaValue: state.translations.setTextareaValue,
    })),
  );

  // Fetch LLM models from site meta
  const { data: llmModelsData, error: llmModelsError } = useQuery(
    GET_LLM_MODELS_QUERY,
    {
      variables: {
        key: "llmModels",
        default: JSON.stringify(FALLBACK_LLM_MODELS),
      },
      errorPolicy: "all", // Continue even if there's an error
    },
  );

  // Parse LLM models with fallback handling
  const llmModels = useMemo(() => {
    try {
      if (llmModelsData?.getSiteMeta) {
        const parsed = JSON.parse(llmModelsData.getSiteMeta);
        if (
          Array.isArray(parsed) &&
          parsed.length > 0 &&
          parsed.every((item) => typeof item === "string")
        ) {
          return parsed;
        }
      }
    } catch (error) {
      console.warn(
        "Failed to parse LLM models from site meta, using fallback:",
        error,
      );
    }

    // If there was an error fetching from GraphQL, log it but gracefully fall back
    if (llmModelsError) {
      console.warn("Error fetching LLM models from site meta:", llmModelsError);
    }

    // Return fallback models if site meta is empty, invalid, or failed to load
    return FALLBACK_LLM_MODELS;
  }, [llmModelsData, llmModelsError]);

  const { run, loading: isAlignmentLoading, cancel } = useStreamResult();
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [chunkBuffer, setChunkBuffer] = useState<string>("");
  const [reasoningBuffer, setReasoningBuffer] = useState<string>("");
  const {
    ref: outputContainerRef,
    onScroll: handleOutputScroll,
    resetAutoScroll: resetOutputAutoScroll,
  } = useAutoScroll<HTMLDivElement>(`${reasoningBuffer}\0${chunkBuffer}`);
  const {
    ref: reasoningContainerRef,
    onScroll: handleReasoningScroll,
    resetAutoScroll: resetReasoningAutoScroll,
  } = useAutoScroll<HTMLDivElement>(reasoningBuffer);

  const { begin } = useLyricOperation();
  const handleAlignment = useCallback(
    (model?: string) => async () => {
      const job = begin();
      const { translations, lyrics } = useLyricsStore.getState();
      const translation = translations.textareaValue;
      const original =
        lyrics?.lines.map((line) => line.content).join("\n") ?? "";
      setChunkBuffer("");
      setReasoningBuffer("");
      resetOutputAutoScroll();
      resetReasoningAutoScroll();
      try {
        const result = await run(
          "/api/llm/translation-alignment",
          { translation, original, model },
          ({ chunk, reasoning, aligned }) => {
            if (typeof chunk === "string") {
              setChunkBuffer((prev) => prev + chunk);
            }
            if (typeof reasoning === "string") {
              setReasoningBuffer((prev) => prev + reasoning);
            }
            if (typeof aligned === "string" && aligned.trim()) return aligned;
          },
        );
        if (result === undefined) return;
        const current = useLyricsStore.getState();
        if (!job.current() || current.translations !== translations) {
          throw new Error("Lyrics or translation changed during alignment.");
        }
        setTextareaValue(result);
        toast.success("Alignment completed");
      } catch (e) {
        toast.error(`Error while aligning: ${e}`);
      }
    },
    [
      begin,
      resetOutputAutoScroll,
      resetReasoningAutoScroll,
      run,
      setTextareaValue,
    ],
  );

  const handleCancelAlignment = useCallback(() => {
    cancel();
    toast.info("Alignment canceled");
    setChunkBuffer("");
    setReasoningBuffer("");
  }, [cancel]);

  const progressValue = chunkBuffer
    ? Math.min(
        100,
        Math.max(
          0,
          (estimateJsonArrayLength(chunkBuffer) * 100) /
            (useLyricsStore.getState().lyrics?.lines?.length || 1),
        ),
      )
    : undefined;

  return (
    <ButtonGroup className="flex flex-row">
      <Button variant="ghost" size="sm" onClick={fixQuotes}>
        Fix quotes
      </Button>
      <DropdownMenu onOpenChange={setModelMenuOpen}>
        <HoverCard>
          <HoverCardTrigger asChild>
            <div className="flex flex-row gap-2">
              <DropdownMenuTrigger asChild>
                <ProgressButton
                  variant="ghost"
                  size="sm"
                  progress={
                    isAlignmentLoading ? (progressValue ?? true) : false
                  }
                  className="flex items-center gap-2"
                >
                  LLM Alignment
                  {isAlignmentLoading ? (
                    <CircularProgress
                      size={16}
                      value={progressValue ?? undefined}
                    />
                  ) : (
                    <ChevronDownIcon />
                  )}
                </ProgressButton>
              </DropdownMenuTrigger>
              {isAlignmentLoading && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Cancel alignment"
                  onClick={handleCancelAlignment}
                >
                  <X />
                </Button>
              )}
            </div>
          </HoverCardTrigger>
          {!modelMenuOpen && (chunkBuffer || reasoningBuffer) && (
            <HoverCardContent
              ref={outputContainerRef}
              onScroll={handleOutputScroll}
              className="p-4 w-auto max-w-[80ch] overflow-y-auto max-h-(--radix-hover-card-content-available-height)"
              side="bottom"
            >
              {reasoningBuffer && (
                <div
                  ref={reasoningContainerRef}
                  onScroll={handleReasoningScroll}
                  className="mt-4 p-4 max-h-16 overflow-y-auto text-muted-foreground italic whitespace-pre-wrap"
                >
                  {reasoningBuffer}
                </div>
              )}
              <pre>{chunkBuffer || "…"}</pre>
            </HoverCardContent>
          )}
        </HoverCard>

        <DropdownMenuContent>
          {llmModels.map((model) => (
            <DropdownMenuItem
              key={model}
              disabled={isAlignmentLoading}
              onSelect={() => handleAlignment(model)()}
            >
              {model}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  );
}
