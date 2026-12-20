import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CoverArtPanel from "./coverArt";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const createObjectURL = vi.fn(() => "blob:cover");
const revokeObjectURL = vi.fn();
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    },
  );
  vi.stubGlobal(
    "fetch",
    request.mockResolvedValue(Response.json({ status: 200 })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function renderPanel() {
  return render(
    <CoverArtPanel
      fileId={4}
      trackName="Example"
      hasCover={false}
      hasSong={false}
      hasAlbum={false}
      refresh={vi.fn()}
    />,
  );
}

function pasteImage() {
  const file = new File(["art"], "pasted.png", { type: "image/png" });
  fireEvent.paste(document.body, {
    clipboardData: {
      files: [file],
      items: [{ kind: "file", type: file.type, getAsFile: () => file }],
    },
  });
}

it("opens one image picker from the keyboard and only sends the selected file on Apply", async () => {
  const user = userEvent.setup();
  renderPanel();
  const picker = screen.getByRole("button", { name: "Select file" });
  const input = screen.getByLabelText("Cover image");
  const clicked = vi.fn();
  input.addEventListener("click", clicked);
  picker.focus();
  await user.keyboard("{Enter}");
  expect(clicked).toHaveBeenCalledOnce();
  expect(input).not.toHaveAttribute("multiple");

  const image = new File(["art"], "Cover.JPG", { type: "image/jpeg" });
  await user.upload(input, image);
  expect(await screen.findByAltText("Selected cover art")).toHaveAttribute(
    "src",
    "blob:cover",
  );
  expect(request).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Apply" }));
  expect(request).toHaveBeenCalledOnce();
  const [url, options] = request.mock.calls[0];
  expect(url).toBe("/api/files/4/cover");
  expect(options?.method).toBe("PATCH");
  const body = options?.body;
  expect(body instanceof FormData && body.get("cover")).toBe(image);
});

it.each([
  [new File(["text"], "fake.png", { type: "text/plain" })],
  [new File(["art"], "cover.svg", { type: "image/svg+xml" })],
  [new File([], "empty.jpg", { type: "image/jpeg" })],
  [new File(["art"], "one.png"), new File(["art"], "two.png")],
])(
  "rejects an invalid cover drop without applying a stale selection (%#)",
  async (...files) => {
    renderPanel();
    pasteImage();
    await screen.findByAltText("Selected cover art");
    fireEvent.drop(screen.getByText("Cover to upload"), {
      dataTransfer: { files, types: ["Files"] },
    });
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByAltText("Selected cover art")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    expect(request).not.toHaveBeenCalled();
  },
);

it("reuses the preview across renders and releases it on URL import and unmount", async () => {
  const user = userEvent.setup();
  const { unmount } = renderPanel();
  pasteImage();
  await screen.findByAltText("Selected cover art");
  await user.type(
    screen.getByPlaceholderText("Import from URL"),
    "https://example.org/cover.jpg",
  );
  expect(createObjectURL).toHaveBeenCalledOnce();
  expect(revokeObjectURL).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Import" }));
  expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:cover");
  expect(screen.getByAltText("Selected cover art")).toHaveAttribute(
    "src",
    "https://example.org/cover.jpg",
  );
  pasteImage();
  unmount();
  expect(revokeObjectURL).toHaveBeenCalledTimes(2);
});

it("dismisses the drag prompt when the user cancels without leaving the panel", async () => {
  renderPanel();
  const target = screen.getByText("Cover to upload");
  const dataTransfer = {
    files: [new File(["art"], "cover.png")],
    types: ["Files"],
  };
  fireEvent.dragEnter(target, { dataTransfer });
  await screen.findByText(/Drop one image/);
  fireEvent.dragEnd(document, { dataTransfer });
  expect(screen.queryByText(/Drop one image/)).not.toBeInTheDocument();
  fireEvent.dragEnter(document.body, { dataTransfer });
  expect(screen.queryByText(/Drop one image/)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
});

it("keeps an unpreviewable TIF available for retry after a non-text server error", async () => {
  const user = userEvent.setup();
  request.mockResolvedValueOnce(
    Response.json({ message: {} }, { status: 500 }),
  );
  renderPanel();
  const file = new File(["art"], "scan.tif", { type: "image/tiff" });
  await user.upload(screen.getByLabelText("Cover image"), file);
  fireEvent.error(await screen.findByAltText("Selected cover art"));
  expect(screen.getByText("scan.tif")).toBeVisible();
  const apply = screen.getByRole("button", { name: "Apply" });
  await user.click(apply);
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(
    "Cover update failed (HTTP 500).",
  );
  expect(apply).toBeEnabled();
  await user.click(apply);
  expect(toast.success).toHaveBeenCalledOnce();
});
