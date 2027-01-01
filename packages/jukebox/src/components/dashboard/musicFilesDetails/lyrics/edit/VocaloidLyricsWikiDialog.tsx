import { skipToken, useLazyQuery, useQuery } from "@apollo/client/react";
import { Button } from "@lyricova/components/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@lyricova/components/components/ui/dialog";
import { Input } from "@lyricova/components/components/ui/input";
import { Label } from "@lyricova/components/components/ui/label";
import { ProgressButton } from "@lyricova/components/components/ui/progress-button";
import { graphql } from "@lyricova/components/gql";
import type {
  VocaloidLyricsKind,
  VocaloidLyricsWikiEntry,
  VocaloidLyricsWikiSearchResult,
} from "@lyricova/components/gql/schema";
import { BadgeInfo, Copy, Scale } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import TooltipIconButton from "../../../TooltipIconButton";

const SEARCH = graphql(`
  query SearchVocaloidLyricsWiki($keyword: String!) {
    vocaloidLyricsWikiSearch(keyword: $keyword) {
      id
      title
      url
    }
  }
`);

const ARTICLE = graphql(`
  query VocaloidLyricsWikiArticle($id: Int!) {
    vocaloidLyricsWikiArticle(id: $id) {
      kind
      label
      version
      text
      credits
      terms
    }
  }
`);

const kindLabels: Record<VocaloidLyricsKind, string> = {
  ORIGINAL: "Original",
  ROMANIZATION: "Romanization",
  TRANSLATION: "Translation",
  UNKNOWN: "Unclassified",
};

function LyricsEntry({ entry }: { entry: VocaloidLyricsWikiEntry }) {
  const id = useId();
  const [details, setDetails] = useState<"credits" | "terms" | null>(null);
  const kind = kindLabels[entry.kind];
  const terms = entry.terms.length
    ? entry.terms
    : ["No entry-specific terms found. Check the source before reuse."];

  async function copy() {
    try {
      await navigator.clipboard.writeText(entry.text);
      toast.success("Copied!");
    } catch (error) {
      console.error("Could not copy wiki lyrics:", error);
      toast.error("Failed to copy lyrics.");
    }
  }

  return (
    <article className="rounded-md border p-3" aria-labelledby={id}>
      {entry.version && (
        <p className="text-xs text-muted-foreground">{entry.version}</p>
      )}
      <div className="flex items-center justify-between gap-2">
        <h3 id={id} className="min-w-0 break-words text-sm font-medium">
          {entry.label} · {kind}
        </h3>
        <div className="flex shrink-0">
          {entry.credits.length > 0 && (
            <TooltipIconButton
              type="button"
              aria-label="Credits"
              aria-expanded={details === "credits"}
              aria-controls={`${id}-credits`}
              onClick={() =>
                setDetails(details === "credits" ? null : "credits")
              }
              title={
                <span className="block max-w-60 whitespace-pre-line">
                  {entry.credits.join("\n")}
                </span>
              }
            >
              <BadgeInfo />
            </TooltipIconButton>
          )}
          <TooltipIconButton
            type="button"
            aria-label="Terms"
            aria-expanded={details === "terms"}
            aria-controls={`${id}-terms`}
            onClick={() => setDetails(details === "terms" ? null : "terms")}
            title={
              <span className="block max-w-60 whitespace-pre-line">
                {terms.join("\n")}
              </span>
            }
          >
            <Scale />
          </TooltipIconButton>
          <TooltipIconButton
            type="button"
            aria-label={`Copy ${entry.label} ${kind.toLowerCase()}`}
            title="Copy lyrics"
            onClick={copy}
          >
            <Copy />
          </TooltipIconButton>
        </div>
      </div>
      {entry.credits.length > 0 && (
        <div
          id={`${id}-credits`}
          role="region"
          aria-label="Credits"
          hidden={details !== "credits"}
          className="mb-2 whitespace-pre-line text-sm"
        >
          {entry.credits.join("\n")}
        </div>
      )}
      <div
        id={`${id}-terms`}
        role="region"
        aria-label="Terms"
        hidden={details !== "terms"}
        className="mb-2 whitespace-pre-line text-sm"
      >
        {terms.join("\n")}
      </div>
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2 text-sm">
        {entry.text}
      </pre>
    </article>
  );
}

interface Props {
  isOpen: boolean;
  toggleOpen: (value: boolean) => void;
  keyword?: string;
}

export default function VocaloidLyricsWikiDialog({
  isOpen,
  toggleOpen,
  keyword = "",
}: Props) {
  const fieldId = useId();
  const [term, setTerm] = useState(keyword.slice(0, 300));
  const [selected, setSelected] = useState<VocaloidLyricsWikiSearchResult>();
  const [search, results] = useLazyQuery(SEARCH, { errorPolicy: "all" });
  const article = useQuery(
    ARTICLE,
    isOpen && selected
      ? { variables: { id: selected.id }, fetchPolicy: "no-cache" }
      : skipToken,
  );
  const entries = article.data?.vocaloidLyricsWikiArticle;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const keyword = term.trim();
    if (keyword) void search({ variables: { keyword } });
  }

  return (
    <Dialog open={isOpen} onOpenChange={toggleOpen}>
      <DialogContent className="sm:max-w-[650px] max-h-[90vh] grid-rows-[auto_minmax(0,1fr)_auto]">
        <DialogHeader>
          <DialogTitle>
            {selected?.title ?? "Search Vocaloid Lyrics Wiki"}
          </DialogTitle>
          <DialogDescription>
            {selected ? (
              <>
                Credits and terms are as reported by the wiki. Check the{" "}
                <a
                  className="underline"
                  href={selected.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  source article
                </a>{" "}
                before reusing lyrics.
              </>
            ) : (
              "Search song articles by title or keyword."
            )}
          </DialogDescription>
        </DialogHeader>
        {selected ? (
          <div className="space-y-3 overflow-y-auto">
            {article.loading ? (
              <p role="status">Loading lyrics…</p>
            ) : article.error ? (
              <p role="alert">Could not load lyrics: {article.error.message}</p>
            ) : entries?.length ? (
              entries.map((entry, index) => (
                <LyricsEntry key={`${selected.id}-${index}`} entry={entry} />
              ))
            ) : (
              <p role="status">
                {entries === null
                  ? "Article not found."
                  : "No recognizable lyrics found in this article."}
              </p>
            )}
          </div>
        ) : (
          <div className="flex min-h-0 flex-col gap-3">
            <form onSubmit={submit} className="flex items-end gap-2">
              <div className="grid flex-1 gap-2">
                <Label htmlFor={fieldId}>Keyword</Label>
                <Input
                  id={fieldId}
                  value={term}
                  onChange={(event) => setTerm(event.target.value)}
                  required
                  maxLength={300}
                />
              </div>
              <ProgressButton
                type="submit"
                variant="secondary"
                disabled={!term.trim()}
                progress={results.loading}
              >
                Search
              </ProgressButton>
            </form>
            {results.error ? (
              <p role="alert">
                Could not search the wiki: {results.error.message}
              </p>
            ) : results.data?.vocaloidLyricsWikiSearch.length ? (
              <div className="overflow-y-auto">
                {results.data.vocaloidLyricsWikiSearch.map((result) => (
                  <button
                    key={result.id}
                    type="button"
                    onClick={() => setSelected(result)}
                    className="block w-full rounded-md p-2 text-left text-sm hover:bg-accent"
                  >
                    {result.title}
                  </button>
                ))}
              </div>
            ) : results.called && !results.loading ? (
              <p role="status">No songs found.</p>
            ) : null}
          </div>
        )}
        <DialogFooter>
          {selected && (
            <Button variant="outline" onClick={() => setSelected(undefined)}>
              Back to results
            </Button>
          )}
          <Button variant="outline" onClick={() => toggleOpen(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
