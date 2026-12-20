import { toast } from "sonner";
import { useNamedState } from "../../../hooks/useNamedState";
import type { ChangeEvent } from "react";
import { useCallback, useEffect } from "react";
import { useFileDropzone } from "@/hooks/useFileDropzone";
import {
  filePickerAccept,
  matchesFileFormat,
} from "@/frontendUtils/uploadFiles";
import { Music, ImageOff } from "lucide-react";
import { Button } from "@lyricova/components/components/ui/button";
import { Input } from "@lyricova/components/components/ui/input";

// Mirror the file extensions accepted by MusicFileController's cover upload.
const jpegTypes = ["image/jpeg", "image/jpg", "image/pjpeg"];
const coverFormats = {
  ".jpg": jpegTypes,
  ".jpeg": jpegTypes,
  ".png": ["image/png", "image/x-png"],
  ".gif": ["image/gif"],
  ".webp": ["image/webp"],
  ".bmp": ["image/bmp", "image/x-ms-bmp"],
  ".tif": ["image/tiff", "image/tif"],
};
const coverAccept = filePickerAccept(coverFormats);

type SelectedImage =
  | { kind: "file"; file: File }
  | { kind: "url"; url: string }
  | { kind: "error"; message: string };

interface Props {
  fileId: number;
  trackName: string;
  hasCover: boolean;
  hasSong: boolean;
  hasAlbum: boolean;
  songCoverUrl?: string | null;
  albumCoverUrl?: string | null;
  refresh: () => unknown | Promise<unknown>;
}

export default function CoverArtPanel({
  fileId,
  hasCover,
  trackName,
  hasSong,
  songCoverUrl,
  hasAlbum,
  albumCoverUrl,
  refresh,
}: Props) {
  const [selectedImage, setSelectedImage] = useNamedState<SelectedImage | null>(
    null,
    "selectedImage",
  );
  const [urlField, setUrlField] = useNamedState<string>("", "urlField");
  const [previewUrl, setPreviewUrl] = useNamedState<string | null>(
    null,
    "previewUrl",
  );
  const [isSubmitting, toggleSubmitting] = useNamedState(false, "isSubmitting");
  const [cacheBustingToken, setCacheBustingToken] = useNamedState(
    new Date().getTime(),
    "cacheBustingToken",
  );

  const handleUrlFieldOnChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setUrlField(event.target.value);
    },
    [setUrlField],
  );

  const rejectCover = useCallback(
    (message: string) => setSelectedImage({ kind: "error", message }),
    [setSelectedImage],
  );
  const selectCover = useCallback(
    ([file]: File[]) => {
      if (!matchesFileFormat(file, coverFormats)) {
        rejectCover("Choose a JPG, PNG, GIF, WebP, BMP or TIF image.");
      } else if (file.size === 0) {
        rejectCover("The image file is empty.");
      } else {
        setSelectedImage({ kind: "file", file });
      }
    },
    [rejectCover, setSelectedImage],
  );
  const {
    rootProps,
    getInputProps,
    isDragActive,
    isProcessing,
    clearFiles,
    open,
  } = useFileDropzone({
    multiple: false,
    onFiles: selectCover,
    onError: rejectCover,
  });

  const setImageUrl = useCallback(
    (url: string) => () => {
      clearFiles();
      setSelectedImage({ kind: "url", url });
    },
    [clearFiles, setSelectedImage],
  );

  useEffect(() => {
    if (selectedImage?.kind !== "file") {
      setPreviewUrl(selectedImage?.kind === "url" ? selectedImage.url : null);
      return;
    }
    const url = URL.createObjectURL(selectedImage.file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedImage, setPreviewUrl]);

  const canApply =
    selectedImage !== null &&
    selectedImage.kind !== "error" &&
    !isSubmitting &&
    !isProcessing;
  const applyCover = useCallback(async () => {
    if (!canApply) return;

    const data = new FormData();
    if (selectedImage.kind === "url") {
      data.append("url", selectedImage.url);
    } else {
      data.append("cover", selectedImage.file);
    }

    toggleSubmitting(true);
    try {
      const result = await fetch(`/api/files/${fileId}/cover`, {
        method: "PATCH",
        body: data,
      });

      if (result.status === 200) {
        toast.success("Cover image updated.");
        await refresh();
        setCacheBustingToken(new Date().getTime());
      } else {
        const body: { message?: unknown } | null = await result
          .json()
          .catch(() => null);
        toast.error(
          typeof body?.message === "string" && body.message.trim()
            ? body.message
            : `Cover update failed (HTTP ${result.status}).`,
        );
      }
    } catch (e) {
      toast.error(`Error occurred while saving cover: ${e}`);
    } finally {
      toggleSubmitting(false);
    }
  }, [
    canApply,
    fileId,
    refresh,
    selectedImage,
    setCacheBustingToken,
    toggleSubmitting,
  ]);

  return (
    <div
      className="relative grid grid-cols-1 @2xl/dashboard:grid-cols-2 @4xl/dashboard:grid-cols-4 gap-6"
      {...rootProps}
    >
      {isDragActive && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-secondary/80 border-2 border-secondary z-10">
          Drop one image here to set the cover.
        </div>
      )}
      <div>
        <h2 className="text-lg font-semibold mb-3">Current cover</h2>
        <div className="relative w-full pt-[100%] mb-2 bg-secondary rounded-lg overflow-hidden">
          {hasCover ? (
            <img
              src={`/api/files/${fileId}/cover?t=${cacheBustingToken}`}
              alt="Cover art"
              className="absolute inset-0 w-full h-full object-contain"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center">
              {hasCover ? <Music /> : <ImageOff />}
            </div>
          )}
        </div>
        <Button asChild variant="outline" className="w-full">
          <a
            href={`https://www.google.com/search?q=${encodeURIComponent(
              trackName,
            )}`}
            target="_blank"
            rel="noreferrer"
          >
            Search on Google
          </a>
        </Button>
      </div>
      <div>
        <h2 className="text-lg font-semibold mb-3">From song entity</h2>
        <div className="relative w-full pt-[100%] mb-2 bg-secondary rounded-lg overflow-hidden">
          {hasSong ? (
            <img
              src={songCoverUrl ?? undefined}
              alt="Song cover art"
              className="absolute inset-0 w-full h-full object-contain"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center">
              {hasSong ? <Music /> : <ImageOff />}
            </div>
          )}
        </div>
        <Button
          variant="outline"
          className="w-full"
          disabled={!hasSong || !songCoverUrl}
          onClick={songCoverUrl ? setImageUrl(songCoverUrl) : undefined}
        >
          Use this
        </Button>
      </div>
      <div>
        <h2 className="text-lg font-semibold mb-3">From album entity</h2>
        <div className="relative w-full pt-[100%] mb-2 bg-secondary rounded-lg overflow-hidden">
          {hasAlbum && !!albumCoverUrl ? (
            <img
              src={albumCoverUrl}
              alt="Album cover art"
              className="absolute inset-0 w-full h-full object-contain"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center">
              {hasAlbum ? <Music /> : <ImageOff />}
            </div>
          )}
        </div>
        <Button
          variant="outline"
          className="w-full"
          disabled={!hasAlbum || !albumCoverUrl}
          onClick={albumCoverUrl ? setImageUrl(albumCoverUrl) : undefined}
        >
          Use this
        </Button>
      </div>
      <div>
        <h2 className="text-lg font-semibold mb-3">Cover to upload</h2>
        <div className="relative w-full pt-[100%] mb-2 bg-secondary rounded-lg overflow-hidden">
          {selectedImage?.kind === "error" ? (
            <div
              role="alert"
              className="absolute inset-0 flex items-center justify-center p-3 text-center text-sm text-destructive-foreground"
            >
              {selectedImage.message}
            </div>
          ) : previewUrl ? (
            <img
              key={previewUrl}
              src={previewUrl}
              onError={() => setPreviewUrl(null)}
              alt="Selected cover art"
              className="absolute inset-0 w-full h-full object-contain"
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center text-sm">
              <ImageOff />
              {selectedImage?.kind === "file" && (
                <span className="max-w-full truncate">
                  {selectedImage.file.name}
                </span>
              )}
            </div>
          )}
        </div>
        <Button
          type="button"
          variant="default"
          className="w-full"
          disabled={!canApply}
          onClick={applyCover}
        >
          {isSubmitting ? "Applying..." : "Apply"}
        </Button>
      </div>
      <div className="col-span-full">
        <input
          {...getInputProps({
            accept: coverAccept,
            "aria-label": "Cover image",
          })}
        />
        <div className="flex items-center gap-4">
          <Input
            aria-label="Import from URL"
            placeholder="Import from URL"
            value={urlField}
            onChange={handleUrlFieldOnChange}
          />
          <Button
            variant="outline"
            disabled={!urlField}
            onClick={setImageUrl(urlField)}
          >
            Import
          </Button>
          <Button type="button" variant="outline" onClick={open}>
            Select file
          </Button>
        </div>
      </div>
    </div>
  );
}
