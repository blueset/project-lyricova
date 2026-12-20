import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import UploadMusicFiles from "./clientPage";

vi.mock("../NavHeader", () => ({ NavHeader: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

function dropTrack(name: string, handle?: Promise<null>) {
  const file = new File(["audio"], name);
  fireEvent.drop(screen.getByText(/Drop MP3/), {
    dataTransfer: {
      files: [file],
      types: ["Files"],
      items: [
        {
          kind: "file",
          type: file.type,
          getAsFile: () => file,
          getAsFileSystemHandle: () => handle ?? Promise.resolve(null),
        },
      ],
    },
  });
}

it("keeps a mixed drop in order and sends only valid unique files after Upload", async () => {
  const user = userEvent.setup();
  const send = vi
    .spyOn(XMLHttpRequest.prototype, "send")
    .mockImplementation(() => {});
  const abort = vi.spyOn(XMLHttpRequest.prototype, "abort");
  const mp3 = new File(["one"], "one.mp3", { type: "audio/mpeg" });
  const files = [
    mp3,
    new File(["text"], "bad.mp3", { type: "text/plain" }),
    new File(["two"], "two.FLAC"),
    new File(["three"], "three.aiff", { type: "audio/x-aiff" }),
  ];
  const { unmount } = render(<UploadMusicFiles />);
  fireEvent.drop(screen.getByText(/Drop MP3/), {
    dataTransfer: { files, types: ["Files"] },
  });
  await screen.findByText("three.aiff");
  expect(screen.getByText(/Only MP3/)).toBeVisible();
  fireEvent.paste(document.body, { clipboardData: { files: [mp3] } });
  expect(await screen.findByText(/already in the queue/)).toBeVisible();
  expect(send).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Upload (3)" }));
  expect(
    send.mock.calls.map(([body]) => {
      const file = body instanceof FormData && body.get("file");
      return file instanceof File && file.name;
    }),
  ).toEqual(["one.mp3", "two.FLAC", "three.aiff"]);
  unmount();
  expect(abort).toHaveBeenCalledTimes(3);
});

it("accepts a drop immediately after cancelling Browse without a window focus event", async () => {
  const user = userEvent.setup();
  render(<UploadMusicFiles />);
  await user.click(screen.getByRole("button", { name: "Browse" }));
  fireEvent(
    screen.getByLabelText("Music files"),
    new Event("cancel", { bubbles: true }),
  );

  dropTrack("track.aiff");
  expect(
    await screen.findByRole("button", { name: "Upload (1)" }),
  ).toBeEnabled();
});

it("appends overlapping drops and pastes in selection order", async () => {
  vi.stubGlobal("isSecureContext", true);
  const pending = Promise.withResolvers<null>();
  render(<UploadMusicFiles />);
  dropTrack("first.flac", pending.promise);
  fireEvent.paste(document.body, {
    clipboardData: { files: [new File(["audio"], "pasted.aiff")] },
  });
  dropTrack("last.mp3");
  pending.resolve(null);
  await screen.findByRole("button", { name: "Upload (3)" });
  expect(
    screen
      .getAllByRole("button", { name: /^Remove / })
      .map((el) => el.getAttribute("aria-label")),
  ).toEqual(["Remove first.flac", "Remove pasted.aiff", "Remove last.mp3"]);
});

it("reports a failed read without losing a later batch or submitting early", async () => {
  vi.stubGlobal("isSecureContext", true);
  const pending = Promise.withResolvers<null>();
  render(<UploadMusicFiles />);
  dropTrack("one.mp3");
  const upload = await screen.findByRole("button", { name: "Upload (1)" });
  dropTrack("unreadable.flac", pending.promise);
  dropTrack("two.aiff");
  expect(upload).toBeDisabled();
  pending.reject(new Error("File unavailable"));

  expect(
    await screen.findByRole("button", { name: "Upload (2)" }),
  ).toBeEnabled();
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(
    "Could not read the selected files: File unavailable",
  );
});
