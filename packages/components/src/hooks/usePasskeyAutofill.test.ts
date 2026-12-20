import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePasskeyAutofill } from "./usePasskeyAutofill";

const { passkey, client, router } = vi.hoisted(() => ({
  passkey: vi.fn(),
  client: { resetStore: vi.fn() },
  router: { push: vi.fn() },
}));
vi.mock("../utils/auth", () => ({ authClient: { signIn: { passkey } } }));
vi.mock("@apollo/client/react", () => ({ useApolloClient: () => client }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const destination = () => "/dashboard/webauthn";
const available = vi.fn();

beforeEach(() => {
  available.mockResolvedValue(true);
  vi.stubGlobal("PublicKeyCredential", {
    isConditionalMediationAvailable: available,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it("reports an interrupted options request without completing sign-in", async () => {
  const error = new TypeError("Network request failed");
  passkey.mockRejectedValue(error);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  renderHook(() => usePasskeyAutofill(destination));

  await waitFor(() =>
    expect(log).toHaveBeenCalledWith("Passkey autofill failed:", error),
  );
  expect(client.resetStore).not.toHaveBeenCalled();
  expect(router.push).not.toHaveBeenCalled();
});

it("does not start a passkey request if the page closed during detection", async () => {
  const support = Promise.withResolvers<boolean>();
  available.mockReturnValue(support.promise);
  const { unmount } = renderHook(() => usePasskeyAutofill(destination));
  unmount();
  support.resolve(true);
  await support.promise;
  expect(passkey).not.toHaveBeenCalled();
});

it("does not redirect away from a new page after a late Apollo reset", async () => {
  const reset = Promise.withResolvers<void>();
  passkey.mockResolvedValue({ error: null });
  client.resetStore.mockReturnValue(reset.promise);
  const { unmount } = renderHook(() => usePasskeyAutofill(destination));
  await waitFor(() => expect(client.resetStore).toHaveBeenCalledOnce());

  unmount();
  reset.resolve();
  await reset.promise;
  expect(router.push).not.toHaveBeenCalled();
});
