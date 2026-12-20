import { describe, expect, it } from "vitest";
import {
  MAX_UPLOAD_FILE_SIZE,
  uploadFileKey,
  validateUploadFile,
} from "./uploadQueue";

describe("upload queue validation", () => {
  it.each(["track.mp3", "track.MP3", "track.flac", "track.AIFF"])(
    "accepts %s",
    (name) => {
      expect(validateUploadFile(new File(["a"], name))).toBeNull();
    },
  );

  it.each([
    ["track.mp3", "audio/mpeg"],
    ["track.mp3", "audio/mp3"],
    ["track.flac", "audio/x-flac"],
    ["track.AIFF", "audio/x-aiff"],
    ["track.FLAC", "application/octet-stream"],
  ])("accepts %s reported as %s", (name, type) => {
    expect(
      validateUploadFile({ name, type, size: MAX_UPLOAD_FILE_SIZE }),
    ).toBeNull();
  });

  it("rejects unsupported, empty, and oversized files", () => {
    expect(
      validateUploadFile(new File(["a"], "track.wav", { type: "audio/mpeg" })),
    ).toMatch(/Only MP3/);
    expect(
      validateUploadFile(new File(["a"], "track.mp3", { type: "text/plain" })),
    ).toMatch(/Only MP3/);
    expect(validateUploadFile(new File([], "track.mp3"))).toMatch(/empty/);
    expect(
      validateUploadFile({
        name: "track.mp3",
        type: "audio/mpeg",
        size: MAX_UPLOAD_FILE_SIZE + 1,
      }),
    ).toMatch(/500 MiB/);
  });

  it("uses file identity fields for queue deduplication", () => {
    expect(
      uploadFileKey({ name: "track.mp3", size: 10, lastModified: 20 }),
    ).toBe("track.mp3\u000010\u000020");
  });
});
