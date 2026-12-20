import { fromEvent } from "file-selector";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  useDropzone,
  type DropzoneOptions,
  type FileRejection,
} from "react-dropzone";

type GetFiles = NonNullable<DropzoneOptions["getFilesFromEvent"]>;

interface MusicBatch {
  read: ReturnType<GetFiles>;
  pasted: File[];
}

interface FileDropzoneOptions {
  multiple: boolean;
  onFiles: (files: File[]) => void;
  onError: (message: string) => void;
}

function hasFileItems(transfer: DataTransfer | null) {
  return Array.from(transfer?.items ?? []).some((item) => item.kind === "file");
}

export function useFileDropzone({
  multiple,
  onFiles,
  onError,
}: FileDropzoneOptions) {
  const [inside, setInside] = useState(false);
  const pending = useRef<MusicBatch[]>([]);
  useEffect(
    () => () => {
      pending.current = [];
    },
    [],
  );

  const reportReadError = useCallback(
    (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      onError(`Could not read the selected files: ${message}`);
    },
    [onError],
  );

  const getFilesFromEvent = useCallback<GetFiles>(
    async (event) => {
      const transfer = "dataTransfer" in event ? event.dataTransfer : null;
      // file-selector 5 only reads items. Some transfers expose just a FileList.
      const read =
        transfer && !hasFileItems(transfer)
          ? Promise.resolve(Array.from(transfer.files))
          : fromEvent(event);
      if (!multiple || ("type" in event && event.type === "dragenter"))
        return read;

      // Dropzone commits only the newest read. Music is additive: let that
      // read deliver all outstanding batches, including intervening pastes.
      const batches = pending.current;
      const batch: MusicBatch = { read, pasted: [] };
      batches.push(batch);
      const results = await Promise.allSettled(
        batches.map((item) => item.read),
      );
      if (pending.current.at(-1) !== batch) return [];
      pending.current = [];
      return results.flatMap((result, index) => {
        const { pasted } = batches[index];
        if (result.status === "fulfilled") return result.value.concat(pasted);
        reportReadError(result.reason);
        return pasted;
      });
    },
    [multiple, reportReadError],
  );

  const select = useCallback(
    (files: File[], rejected: FileRejection[] = []) => {
      if (!multiple && files.length + rejected.length > 1) {
        onError("Choose one file at a time.");
      } else if (rejected.length) {
        onError(rejected[0].errors.map((error) => error.message).join(" "));
      } else if (files.length) {
        onFiles(files);
      }
    },
    [multiple, onError, onFiles],
  );

  // Keep the chooser filter on the input so invalid music stays in order.
  // The page-level paste handler also protects editable fields.
  const {
    getRootProps,
    getInputProps,
    inputRef,
    rootRef,
    isDragGlobal,
    isProcessing,
    clearFiles,
  } = useDropzone({
    noClick: true,
    noKeyboard: true,
    noPaste: true,
    multiple,
    getFilesFromEvent,
    onDrop: select,
    onError: reportReadError,
  });

  const rootProps = getRootProps({
    onDrop(event) {
      // A text drop resets Dropzone's processing flag without ending the read.
      const transfer = event.dataTransfer;
      if (isProcessing && !transfer?.files?.length && !hasFileItems(transfer)) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
  });

  // Dropzone's open() can leave drops blocked after a native picker cancel
  // if the browser doesn't fire a window focus event.
  const open = useCallback(() => {
    setInside(false);
    inputRef.current.value = "";
    inputRef.current.click();
  }, [inputRef]);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target;
      if (
        event.defaultPrevented ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      )
        return;
      const files = event.clipboardData?.files;
      if (!files?.length) return;
      event.preventDefault();
      const batch = pending.current.at(-1);
      if (batch) {
        batch.pasted.push(...files);
      } else {
        if (!multiple) clearFiles();
        select(Array.from(files));
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [clearFiles, multiple, select]);

  // A cancelled drag may not send dragleave. Dropzone's async isDragActive
  // can then stay true even when the next drag starts outside the panel.
  useEffect(() => {
    const onDragEnter = (event: DragEvent) => {
      setInside(event.composedPath().includes(rootRef.current));
    };
    document.addEventListener("dragenter", onDragEnter);
    return () => document.removeEventListener("dragenter", onDragEnter);
  }, [rootRef]);

  return {
    rootProps,
    getInputProps,
    open,
    isProcessing,
    clearFiles,
    isDragActive: inside && isDragGlobal,
  };
}
