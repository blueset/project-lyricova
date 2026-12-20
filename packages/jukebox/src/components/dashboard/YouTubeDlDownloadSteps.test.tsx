import "@testing-library/jest-dom/vitest";
import { ApolloLink } from "@apollo/client";
import { MockedProvider } from "@apollo/client/testing/react";
import { Step } from "@lyricova/components/components/ui/stepper";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GraphQLError } from "graphql";
import { useState } from "react";
import { finalize, of, Subject } from "rxjs";
import { afterEach, expect, it, vi } from "vitest";
import YouTubeDlDownloadSteps from "./YouTubeDlDownloadSteps";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Steps() {
  const [step, setStep] = useState(1);
  return (
    <YouTubeDlDownloadSteps
      step={step}
      setStep={setStep}
      firstStep={<Step />}
    />
  );
}

async function verify(info: ApolloLink.Result) {
  const progress = new Subject<ApolloLink.Result>();
  const download = new Subject<ApolloLink.Result>();
  const unsubscribe = vi.fn();
  const link = new ApolloLink(({ operationName }) => {
    if (operationName === "YouTubeDlInfo") return of(info);
    if (operationName === "YouTubeDlDownload") return download;
    if (operationName === "YouTubeDlDownloadProgress") {
      return progress.pipe(finalize(unsubscribe));
    }
    throw new Error(`Unexpected operation: ${operationName}`);
  });
  const user = userEvent.setup();
  render(
    <MockedProvider link={link}>
      <Steps />
    </MockedProvider>,
  );
  await user.type(screen.getByLabelText("URL"), "https://example.test/video");
  await user.click(screen.getByRole("button", { name: "Verify" }));
  return { user, progress, download, unsubscribe };
}

it("displays a rejected lookup and prevents download", async () => {
  await verify({ errors: [new GraphQLError("Playlist not supported")] });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Playlist not supported",
  );
  expect(screen.getByRole("button", { name: "Download" })).toBeDisabled();
});

it("preserves the percentage across the raw download line and releases the subscription on failure", async () => {
  const { user, progress, download, unsubscribe } = await verify({
    data: {
      youtubeDlGetInfo: {
        _filename: "Demo.m4a",
        fulltitle: "Demo",
        formats: [],
      },
    },
  });
  await user.click(await screen.findByRole("button", { name: "Download" }));
  await waitFor(() => expect(progress.observed).toBe(true));
  const bar = screen.getByRole("progressbar", { name: "Download progress" });
  expect(bar).not.toHaveAttribute("aria-valuenow");
  const emit = (update: Record<string, unknown>) =>
    act(() => progress.next({ data: { youTubeDlDownloadProgress: update } }));
  emit({
    __typename: "YouTubeDlProgressValue",
    type: "progress",
    current: 42.5,
    total: 100,
    speed: null,
    eta: null,
  });
  expect(screen.getByText("42.5/100")).toBeVisible();
  emit({
    __typename: "YouTubeDlProgressMessage",
    type: "message",
    message: "[download] 42.5% of 1.00MiB",
  });
  expect(bar).toHaveAttribute("aria-valuenow", "42.5");
  emit({
    __typename: "YouTubeDlProgressMessage",
    type: "message",
    message: "[ExtractAudio] Preparing MP3",
  });
  expect(bar).not.toHaveAttribute("aria-valuenow");

  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await act(async () => download.error(new Error("Download failed")));
  await waitFor(() => expect(unsubscribe).toHaveBeenCalledOnce());
  expect(log).toHaveBeenCalledWith(
    "Error occurred while downloading file",
    expect.any(Error),
  );
  expect(screen.getByRole("button", { name: "Download" })).toBeEnabled();
});
