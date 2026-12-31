import { useCallback, useEffect, useMemo, useRef } from "react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { useNamedState } from "../../../hooks/useNamedState";
import LyricsPreview from "./LyricsPreview";
import { Lyrics } from "lyrics-kit/core";
import EditLyrics from "./lyrics/edit/EditLyrics";
import SearchLyrics from "./lyrics/SearchLyrics";
import TaggingLyrics from "./lyrics/TaggingLyrics";
import EditPlainLyrics from "./lyrics/EditPlainLyrics";
import EditTranslations from "./lyrics/translation/EditTranslations";
import EditFurigana from "./lyrics/furigana/EditFurigana";
import { useApolloClient } from "@apollo/client/react";
import LyricsPreviewPanel from "./lyrics/WebVTTPreview";
import WebAudioTaggingLyrics from "./lyrics/WebAudioTaggingLyrics";
import InlineTagging from "./lyrics/inlineTagging/InlineTagging";
import Roles from "./lyrics/Roles";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@lyricova/components/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@lyricova/components/components/ui/alert-dialog";
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "@lyricova/components/components/ui/tabs";
import {
  Button,
  buttonVariants,
} from "@lyricova/components/components/ui/button";
import { ProgressButton } from "@lyricova/components/components/ui/progress-button";
import { useLyricsStore } from "./lyrics/state/editorState";
import { useShallow } from "zustand/shallow";
import { toast } from "sonner";
import { graphql } from "@lyricova/components/gql";
import { useLyricsDraft } from "./lyrics/state/useLyricsDraft";
import RecoveryDraftDiff from "./lyrics/RecoveryDraftDiff";
import { fileChanges } from "./lyrics/saveLyrics";
import { LyricsProblems } from "./lyrics/LyricsProblems";
import {
  EditorTransport,
  useEditorTransport,
} from "./lyrics/useEditorTransport";
import { inspectSource, validateOutput } from "./lyrics/diagnostics";
import type { SavedLyrics, Format } from "./lyrics/state/sliceTypes";

const VERIFY_SIDECAR = graphql(`
  query VerifyLyricSidecar($fileId: Int!, $ext: String!) {
    musicFile(id: $fileId) {
      lyricsText(ext: $ext)
    }
  }
`);

const REMOVE_SIDECAR = graphql(`
  mutation RemoveLyricSidecar($fileId: Int!, $format: LyricFormat!) {
    removeLyricSidecar(fileId: $fileId, format: $format)
  }
`);

const WRITE_LYRICS_MUTATION = graphql(`
  mutation WriteLyrics($fileId: Int!, $lyrics: String!, $ext: String!) {
    writeLyrics(fileId: $fileId, lyrics: $lyrics, ext: $ext)
  }
`);

const draftTimestampFormatter = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
  hourCycle: "h23",
});

function PreviewPanel({
  fileId,
  plain,
  vtt,
}: {
  fileId: number;
  plain: boolean;
  vtt?: boolean;
}) {
  const text = useLyricsStore((s) => (plain ? s.lrc : s.lrcx));
  const result = useMemo(
    () => inspectSource(text, plain ? "lrc" : "lrcx", 0),
    [text, plain],
  );
  const lyrics = useMemo(
    () => (result.model ? Lyrics.fromJSON(result.model) : null),
    [result.model],
  );
  const error = result.issues.find((i) => i.severity === "error");
  if (!result.model || error)
    return <p>{error?.message ?? "Cannot preview this source."}</p>;
  return vtt ? (
    <LyricsPreviewPanel fileId={fileId} source={result.model} />
  ) : (
    <LyricsPreview lyrics={lyrics} fileId={fileId} className="h-full" />
  );
}

interface Props {
  initialLrc?: string;
  initialLrcx?: string;
  refresh: () => unknown | Promise<unknown>;
  fileId: number;
  isOpen: boolean;
  toggleOpen: (value: boolean) => void;

  title?: string;
  artists?: string;
  duration: number;
  songId?: number;
}

export default function LyricsEditDialog({
  initialLrc,
  initialLrcx,
  refresh,
  fileId,
  isOpen,
  toggleOpen,
  title,
  artists,
  duration,
  songId,
}: Props) {
  const buffers = useLyricsStore(
    useShallow((s) => ({
      saved: s.saved,
      lrc: s.lrc,
      lrcx: s.lrcx,
      removals: s.removals,
      parseError: s.parseError,
      undoLabel: s.undoLabel,
      undoEdit: s.undoEdit,
    })),
  );
  const changes = fileChanges(buffers);
  const { undoLabel, undoEdit, parseError } = buffers;
  const [saveError, setSaveError] = useNamedState("", "saveError");

  const apolloClient = useApolloClient();
  const uncertain = useRef<
    Partial<Record<Format, { session: number; text: string | null }>>
  >({});

  const [submitting, toggleSubmitting] = useNamedState(false, "submitting");
  const [confirmDiscard, setConfirmDiscard] = useNamedState(
    false,
    "confirmDiscard",
  );
  const {
    recoveryDraft,
    acknowledge,
    isRecoveryDraftStale,
    hasUnsavedChanges,
    isReady,
    recoverDraft,
    discardRecoveryDraft,
    flushDraft,
    stopAndClearDraft,
  } = useLyricsDraft({ fileId, initialLrc, initialLrcx, isOpen });

  // Tab status
  const [tabIndex, setTabIndex] = useNamedState("webvttPreview", "tabIndex");
  const [plain, setPlain] = useNamedState(false, "plain");
  const transport = useEditorTransport(isOpen ? fileId : 0);
  const savedLrc = initialLrc ?? "";
  const savedLrcx = initialLrcx || initialLrc || "";

  useEffect(() => {
    if (!isOpen) setConfirmDiscard(false);
  }, [isOpen, setConfirmDiscard]);
  useEffect(() => {
    setSaveError("");
  }, [buffers.lrc, buffers.lrcx, buffers.removals, setSaveError]);

  const closeAndDiscard = useCallback(() => {
    stopAndClearDraft();
    toggleOpen(false);
    setConfirmDiscard(false);
  }, [setConfirmDiscard, stopAndClearDraft, toggleOpen]);

  const handleCloseRequest = useCallback(() => {
    if (!isReady) return;
    if (hasUnsavedChanges()) {
      setConfirmDiscard(true);
    } else {
      closeAndDiscard();
    }
  }, [closeAndDiscard, hasUnsavedChanges, isReady, setConfirmDiscard]);

  const handleSubmit = useCallback(async () => {
    const state = useLyricsStore.getState;
    const session = state().stamp.session;
    toggleSubmitting(true);
    setSaveError("");
    try {
      state().flushPendingEdits();
      const snapshot = state();
      const { stamp, lyrics } = snapshot;
      if (Object.keys(snapshot.pendingTranslations).length)
        throw new Error("Resolve unmatched translation rows before saving.");
      const pending = fileChanges(snapshot)
        .filter(
          (c) =>
            c.action !== "keep" ||
            uncertain.current[c.format]?.session === session,
        )
        .sort(
          (a, b) =>
            Number(a.action === "remove") - Number(b.action === "remove"),
        );
      if (!pending.length) throw new Error("No changes to save.");
      for (const { text, format } of pending) {
        if (text === null) continue;
        if (!text.trim())
          throw new Error(
            `Empty ${format.toUpperCase()}. Choose Remove to delete a file.`,
          );
        const issues =
          format === "lrcx" && lyrics
            ? validateOutput(text, format, lyrics, stamp.revision)
            : inspectSource(text, format, stamp.revision).issues;
        const first = issues.find((i) => i.severity === "error");
        if (first) throw new Error(first.message);
      }
      if (
        pending.some((c) => c.action === "remove") &&
        !window.confirm(
          `Remove ${snapshot.removals.join(" and ")} sidecar files?`,
        )
      )
        return;
      const written: Partial<SavedLyrics> = {};
      try {
        for (const { format, text, action } of pending) {
          if (state().stamp.session !== session) return;
          const prior = uncertain.current[format];
          if (prior?.session === session) {
            const result = await apolloClient.query({
              query: VERIFY_SIDECAR,
              fetchPolicy: "no-cache",
              variables: { fileId, ext: format },
            });
            if (state().stamp.session !== session) return;
            const actual = result.data?.musicFile?.lyricsText;
            if (actual === undefined)
              throw new Error("Unable to verify the previous write.");
            if (
              actual === text ||
              (action === "keep" && actual === prior.text)
            ) {
              delete uncertain.current[format];
              written[format] = actual;
              continue;
            }
            if (actual !== prior.text && actual !== snapshot.saved[format])
              throw new Error(
                `${format.toUpperCase()} changed outside the editor. Review the stored file before retrying.`,
              );
            delete uncertain.current[format];
          }
          if (action === "keep") continue;
          let confirmed;
          try {
            confirmed =
              text === null
                ? (
                    await apolloClient.mutate({
                      mutation: REMOVE_SIDECAR,
                      variables: {
                        fileId,
                        format: format === "lrc" ? "LRC" : "LRCX",
                      },
                    })
                  ).data?.removeLyricSidecar
                : (
                    await apolloClient.mutate({
                      mutation: WRITE_LYRICS_MUTATION,
                      variables: { fileId, lyrics: text, ext: format },
                    })
                  ).data?.writeLyrics;
          } catch (error) {
            if (
              state().stamp.session === session &&
              !CombinedGraphQLErrors.is(error)
            )
              uncertain.current[format] = { session, text };
            throw error;
          }
          if (confirmed == null && state().stamp.session === session)
            uncertain.current[format] = { session, text };
          if (confirmed !== true)
            throw new Error(
              `Could not confirm ${format.toUpperCase()} write. Retry the remaining changes.`,
            );
          written[format] = text;
        }
      } finally {
        if (Object.keys(written).length) acknowledge(stamp, written);
      }
      if (state().stamp.session !== session) return;
      state().flushPendingEdits();
      if (!state().isCurrent(stamp) || hasUnsavedChanges()) {
        flushDraft();
        toast.info("Saved the submitted version. Newer edits are still open.");
        return;
      }
      stopAndClearDraft();
      toast.success("Lyrics saved.");
      toggleOpen(false);
    } catch (e) {
      if (state().stamp.session !== session) return;
      flushDraft();
      setSaveError(String(e));
      toast.error(`Error occurred while saving: ${e}`);
      return;
    } finally {
      toggleSubmitting(false);
    }
    try {
      await refresh();
    } catch (e) {
      console.error("Lyrics were saved, but refreshing failed.", e);
      toast.error(`Lyrics were saved, but refreshing failed: ${e}`);
    }
  }, [
    acknowledge,
    hasUnsavedChanges,
    setSaveError,
    apolloClient,
    fileId,
    flushDraft,
    refresh,
    stopAndClearDraft,
    toggleOpen,
    toggleSubmitting,
  ]);

  return (
    <>
      <Dialog
        open={isOpen}
        onOpenChange={(open) => {
          if (!open) handleCloseRequest();
        }}
      >
        <DialogContent
          className="flex flex-col gap-0 p-0 rounded-none w-full max-w-dvw sm:max-w-dvw h-full"
          onPointerDownOutside={(e) => e.preventDefault()}
          onFocusOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
        >
          <DialogTitle className="sr-only">Edit lyrics</DialogTitle>
          <EditorTransport value={transport}>
            <Tabs
              value={tabIndex}
              onValueChange={(tab) => {
                useLyricsStore.getState().flushPendingEdits();
                const error = useLyricsStore.getState().parseError;
                if (
                  error &&
                  ![
                    "edit",
                    "editLrc",
                    "download",
                    "preview",
                    "webvttPreview",
                  ].includes(tab)
                ) {
                  toast.error(error);
                  return;
                }
                setTabIndex(tab);
              }}
              className="xl:flex-row gap-2 xl:gap-4 m-4 mb-0 h-0 grow"
            >
              <TabsList
                aria-label="Lyrics edit dialog tabs"
                className="xl:flex-col justify-center-safe xl:items-stretch xl:self-start max-w-full xl:h-auto overflow-auto no-scrollbar shrink-0"
              >
                <TabsTrigger className="xl:justify-start" value="webvttPreview">
                  WebVTT Preview
                </TabsTrigger>
                <TabsTrigger className="xl:justify-start" value="preview">
                  Preview
                </TabsTrigger>
                <TabsTrigger className="xl:justify-start" value="download">
                  Download
                </TabsTrigger>
                <TabsTrigger className="xl:justify-start" value="edit">
                  Edit
                </TabsTrigger>
                <TabsTrigger className="xl:justify-start" value="editLrc">
                  Edit Plain
                </TabsTrigger>
                <TabsTrigger
                  className="xl:justify-start"
                  value="webAudioTagging"
                >
                  WebAudioAPI Tagging
                </TabsTrigger>
                <TabsTrigger className="xl:justify-start" value="translation">
                  Translation
                </TabsTrigger>
                <TabsTrigger className="xl:justify-start" value="furigana">
                  Furigana
                </TabsTrigger>
                <TabsTrigger className="xl:justify-start" value="inline">
                  Inline Tagging
                </TabsTrigger>
                <TabsTrigger className="xl:justify-start" value="roles">
                  Roles
                </TabsTrigger>
                <TabsTrigger className="xl:justify-start" value="tagging">
                  * Tagging
                </TabsTrigger>
              </TabsList>
              <div className="flex -mr-4 p-0 pr-4 overflow-auto grow">
                <TabsContent value="preview">
                  <PreviewPanel fileId={fileId} plain={plain} />
                </TabsContent>
                <TabsContent value="webvttPreview">
                  <PreviewPanel fileId={fileId} plain={plain} vtt />
                </TabsContent>
                <TabsContent value="download">
                  <SearchLyrics
                    title={title}
                    artists={artists}
                    duration={duration}
                  />
                </TabsContent>
                <TabsContent value="edit">
                  <EditLyrics songId={songId} title={title} />
                </TabsContent>
                <TabsContent value="editLrc">
                  <EditPlainLyrics />
                </TabsContent>
                <TabsContent value="webAudioTagging">
                  <WebAudioTaggingLyrics fileId={fileId} />
                </TabsContent>
                <TabsContent value="tagging">
                  <TaggingLyrics fileId={fileId} />
                </TabsContent>
                <TabsContent value="translation">
                  <EditTranslations songId={songId} />
                </TabsContent>
                <TabsContent value="furigana">
                  <EditFurigana fileId={fileId} songId={songId} />
                </TabsContent>
                <TabsContent value="inline">
                  <InlineTagging fileId={fileId} />
                </TabsContent>
                <TabsContent value="roles">
                  <Roles fileId={fileId} />
                </TabsContent>
              </div>
            </Tabs>
          </EditorTransport>
          <DialogFooter className="flex-row justify-end m-4">
            {(tabIndex === "preview" || tabIndex === "webvttPreview") && (
              <select
                aria-label="Preview source"
                value={plain ? "lrc" : "lrcx"}
                onChange={(e) => setPlain(e.target.value === "lrc")}
              >
                <option value="lrcx">Preview LRCX</option>
                <option value="lrc">Plain LRC</option>
              </select>
            )}
            <LyricsProblems
              duration={duration}
              format={tabIndex === "editLrc" ? "lrc" : "lrcx"}
              jump={(format, line) => {
                setTabIndex(format === "lrc" ? "editLrc" : "edit");
                requestAnimationFrame(() => {
                  const field =
                    document.querySelector<HTMLTextAreaElement>(
                      "#lyrics-source",
                    );
                  if (!field) return;
                  const rows = field.value.split("\n");
                  const start = rows
                    .slice(0, line - 1)
                    .reduce((n, r) => n + r.length + 1, 0);
                  field.focus();
                  field.setSelectionRange(
                    start,
                    start + (rows[line - 1]?.length ?? 0),
                  );
                });
              }}
            />
            {(saveError || parseError) && (
              <span role="alert" className="text-destructive">
                {saveError || parseError}
              </span>
            )}
            <div className="mr-auto text-xs">
              <span>
                Playback:{" "}
                {changes[1].text !== null
                  ? "LRCX"
                  : changes[0].text !== null
                    ? "LRC"
                    : "None"}
              </span>
              {changes.map(({ format, action }) => (
                <label className="ml-3" key={format}>
                  {format.toUpperCase()}: {action}
                  {buffers.saved[format] !== null && (
                    <>
                      {" "}
                      <input
                        type="checkbox"
                        disabled={submitting}
                        checked={action === "remove"}
                        onChange={(e) =>
                          useLyricsStore.setState((s) => {
                            s.removals = e.target.checked
                              ? [...s.removals, format]
                              : s.removals.filter((f) => f !== format);
                            s.stamp.revision++;
                          })
                        }
                      />{" "}
                      Remove
                    </>
                  )}
                </label>
              ))}
            </div>
            {undoLabel && (
              <Button variant="outline" onClick={undoEdit}>
                Undo {undoLabel}
              </Button>
            )}
            <Button
              disabled={!isReady}
              onClick={handleCloseRequest}
              variant="secondary"
            >
              Cancel
            </Button>
            <ProgressButton
              disabled={!isReady}
              progress={submitting}
              onClick={handleSubmit}
              variant="default"
            >
              Save
            </ProgressButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={recoveryDraft !== null}>
        <AlertDialogContent className="max-h-[calc(100dvh-2rem)] overflow-auto sm:max-w-4xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Recover unsaved lyrics?</AlertDialogTitle>
            <AlertDialogDescription>
              A draft for this music file was last updated{" "}
              {recoveryDraft
                ? draftTimestampFormatter.format(
                    new Date(recoveryDraft.updatedAt),
                  )
                : ""}
              .{" "}
              {isRecoveryDraftStale
                ? "The saved lyrics changed after this draft was created. Recovering it may replace newer work when you save."
                : "Choose whether to continue from the draft or discard it and use the saved lyrics."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {recoveryDraft && (
            <div className="grid gap-2">
              <RecoveryDraftDiff
                title="LRCX"
                savedValue={savedLrcx}
                draftValue={recoveryDraft.lrcx}
              />
              <RecoveryDraftDiff
                title="LRC"
                savedValue={savedLrc}
                draftValue={recoveryDraft.lrc}
              />
              {Object.entries(recoveryDraft.pendingTranslations ?? {}).map(
                ([language, text]) => (
                  <RecoveryDraftDiff
                    key={language}
                    title={`Unplaced translation (${language || "Unknown"})`}
                    savedValue=""
                    draftValue={text}
                  />
                ),
              )}
              {!!recoveryDraft.removals?.length && (
                <p>Pending removal: {recoveryDraft.removals.join(", ")}</p>
              )}
              {!!recoveryDraft.pendingTiming?.length && (
                <p>
                  Pending timing changes: {recoveryDraft.pendingTiming.length}
                </p>
              )}
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel onClick={discardRecoveryDraft}>
              Discard draft
            </AlertDialogCancel>
            <AlertDialogAction onClick={recoverDraft}>
              Recover draft
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
            <AlertDialogDescription>
              This will delete the autosaved draft for this music file.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Continue editing</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              onClick={closeAndDiscard}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
