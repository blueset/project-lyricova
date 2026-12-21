"use client";

import { createAuthClient } from "better-auth/react";
import { adminClient, usernameClient } from "better-auth/client/plugins";
import { passkeyClient } from "@better-auth/passkey/client";
import { resetPostHog } from "./telemetry";

export const authClient = createAuthClient({
  plugins: [usernameClient(), adminClient(), passkeyClient()],
});

export async function signOut() {
  const result = await authClient.signOut();
  if (!result.error) resetPostHog();
  return result;
}
