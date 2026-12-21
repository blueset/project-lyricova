import { MockedProvider } from "@apollo/client/testing/react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CurrentUserDocument } from "../gql/graphql";
import { signOut } from "../utils/auth";
import { AuthContext, useAuthContext } from "./AuthContext";

const { useSession, requestSignOut, router, postHog } = vi.hoisted(() => ({
  useSession: vi.fn(),
  requestSignOut: vi.fn(),
  router: { push: vi.fn() },
  postHog: {
    init: vi.fn(),
    has_opted_out_capturing: vi.fn(() => false),
    identify: vi.fn(),
    reset: vi.fn(),
  },
}));
vi.mock("better-auth/react", () => ({
  createAuthClient: () => ({ useSession, signOut: requestSignOut }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("posthog-js", () => ({ default: postHog }));

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_TELEMETRY_ENABLED", "1");
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_fixture");
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

function Account() {
  const { user } = useAuthContext();
  return <span>{user?.displayName ?? "Guest"}</span>;
}

function renderAccount({ noRedirect = false, pending = false } = {}) {
  const profiles = [1, 2].map((id) => ({
    request: { query: CurrentUserDocument },
    delay: pending && id === 1 ? Infinity : 0,
    result: {
      data: {
        currentUser: {
          id,
          username: `user${id}`,
          displayName: `User ${id}`,
          role: "admin",
          creationDate: 0,
          emailMD5: "test",
        },
      },
    },
  }));
  const page = (id: number | null) => {
    useSession.mockReturnValue({
      data: id === null ? null : { user: { id: String(id) } },
      isPending: false,
      error: null,
    });
    return (
      <MockedProvider mocks={profiles}>
        <AuthContext noRedirect={noRedirect}>
          <Account />
        </AuthContext>
      </MockedProvider>
    );
  };
  const { rerender } = render(page(1));
  return (id: number | null) => rerender(page(id));
}

it("drops the skipped user and waits for the next session's own profile", async () => {
  const setSession = renderAccount({ noRedirect: true });
  expect(await screen.findByText("User 1")).toBeVisible();
  await waitFor(() => expect(postHog.identify).toHaveBeenCalledOnce());

  setSession(null);
  expect(screen.getByText("Guest")).toBeVisible();
  await waitFor(() => expect(postHog.reset).toHaveBeenCalledOnce());

  setSession(2);
  expect(screen.getByText("Guest")).toBeVisible();
  expect(await screen.findByText("User 2")).toBeVisible();
  await waitFor(() =>
    expect(postHog.identify.mock.calls.map(([id]) => id)).toEqual(["1", "2"]),
  );
  expect(router.push).not.toHaveBeenCalled();
});

it("only clears the identity on successful sign-out outside an account layout", async () => {
  requestSignOut.mockResolvedValueOnce({ error: { message: "Failed" } });
  await signOut();
  await vi.dynamicImportSettled();
  expect(postHog.reset).not.toHaveBeenCalled();

  requestSignOut.mockResolvedValueOnce({ error: null });
  await signOut();
  await waitFor(() => expect(postHog.reset).toHaveBeenCalledOnce());
});

it("does not identify an opted-out visitor or erase their choice on logout", async () => {
  postHog.has_opted_out_capturing.mockReturnValue(true);
  const setSession = renderAccount({ noRedirect: true });
  expect(await screen.findByText("User 1")).toBeVisible();
  await vi.dynamicImportSettled();
  setSession(null);
  await vi.dynamicImportSettled();
  expect(postHog.identify).not.toHaveBeenCalled();
  expect(postHog.reset).not.toHaveBeenCalled();
});

it("does not reuse an in-flight profile after the session ends", async () => {
  const setSession = renderAccount({ pending: true });
  expect(router.push).not.toHaveBeenCalled();
  setSession(null);
  expect(router.push).toHaveBeenCalledWith("/login");
  setSession(2);
  expect(await screen.findByText("User 2")).toBeVisible();
});

it.each([false, true])(
  "switches accounts without redirecting when the first lookup is pending: %s",
  async (pending) => {
    const setSession = renderAccount({ pending });
    if (!pending) expect(await screen.findByText("User 1")).toBeVisible();
    setSession(2);
    expect(screen.getByText("Guest")).toBeVisible();
    expect(await screen.findByText("User 2")).toBeVisible();
    await waitFor(() => expect(postHog.reset).toHaveBeenCalledOnce());
    expect(router.push).not.toHaveBeenCalled();
  },
);
