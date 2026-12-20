"use client";

import { useApolloClient } from "@apollo/client/react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { authClient } from "../utils/auth";

export function usePasskeyAutofill(loginDestination: () => string) {
  const apolloClient = useApolloClient();
  const router = useRouter();

  useEffect(() => {
    const credential = window.PublicKeyCredential;
    if (!credential?.isConditionalMediationAvailable) return;

    const controller = new AbortController();
    const { signal } = controller;
    async function autofill() {
      const available = await credential.isConditionalMediationAvailable();
      if (!available || signal.aborted) return;

      const result = await authClient.signIn.passkey({
        autoFill: true,
        fetchOptions: { signal },
      });
      if (signal.aborted || result.error) return;

      await apolloClient.resetStore();
      if (!signal.aborted) router.push(loginDestination());
    }

    // The options request can reject before Better Auth returns a result.
    void autofill().catch((error: unknown) => {
      if (!signal.aborted) console.error("Passkey autofill failed:", error);
    });
    return () => controller.abort();
  }, [apolloClient, loginDestination, router]);
}
