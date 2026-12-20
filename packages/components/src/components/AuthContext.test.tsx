import { MockedProvider } from "@apollo/client/testing/react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CurrentUserDocument } from "../gql/graphql";
import { AuthContext, useAuthContext } from "./AuthContext";

const { useSession, router, postHog } = vi.hoisted(() => ({
  useSession: vi.fn(),
  router: { push: vi.fn() },
  postHog: { identify: vi.fn() },
}));
vi.mock("../utils/auth", () => ({ authClient: { useSession } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("posthog-js/react", () => ({ usePostHog: () => postHog }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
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
  vi.stubEnv("NEXT_PUBLIC_TELEMETRY_ENABLED", "1");
  const setSession = renderAccount({ noRedirect: true });
  expect(await screen.findByText("User 1")).toBeVisible();

  setSession(null);
  expect(screen.getByText("Guest")).toBeVisible();

  setSession(2);
  expect(screen.getByText("Guest")).toBeVisible();
  expect(await screen.findByText("User 2")).toBeVisible();
  expect(postHog.identify.mock.calls.map(([id]) => id)).toEqual(["1", "2"]);
  expect(router.push).not.toHaveBeenCalled();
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
    expect(router.push).not.toHaveBeenCalled();
  },
);
