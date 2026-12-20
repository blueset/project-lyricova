import { useCallback, useEffect, useState } from "react";
import { useDropzone, type FileRejection } from "react-dropzone";

interface FileDropzoneOptions {
  multiple: boolean;
  onFiles: (files: File[]) => void;
  onError: (message: string) => void;
}

export function useFileDropzone({
  multiple,
  onFiles,
  onError,
}: FileDropzoneOptions) {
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
      select(Array.from(files));
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [select]);

  // Keep the chooser filter on the input: music needs all dropped files in
  // their original order, including invalid ones, for per-file feedback.
  const { getRootProps, getInputProps, open, rootRef, isDragGlobal } =
    useDropzone({
      noClick: true,
      noKeyboard: true,
      multiple,
      onDrop: select,
      onError: (error) =>
        onError(`Could not read the selected files: ${error.message}`),
    });

  // A cancelled drag may not send dragleave. Dropzone's async isDragActive
  // can then stay true even when the next drag starts outside the panel.
  const [inside, setInside] = useState(false);
  useEffect(() => {
    const onDragEnter = (event: DragEvent) => {
      setInside(event.composedPath().includes(rootRef.current));
    };
    document.addEventListener("dragenter", onDragEnter);
    return () => document.removeEventListener("dragenter", onDragEnter);
  }, [rootRef]);

  return {
    getRootProps,
    getInputProps,
    open,
    isDragActive: inside && isDragGlobal,
  };
}
