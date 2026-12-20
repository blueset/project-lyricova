import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import UploadMusicFiles from "./clientPage";

vi.mock("../NavHeader", () => ({ NavHeader: () => null }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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
