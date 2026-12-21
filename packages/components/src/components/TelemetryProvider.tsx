"use client";

import { useEffect, type ReactNode } from "react";
import clarity from "@microsoft/clarity";
import { isTelemetryEnabled, loadPostHog } from "../utils/telemetry";

type ClarityWindow = Window & {
  clarity: (
    command: "consentv2",
    options: {
      ad_Storage: "granted";
      analytics_Storage: "granted";
    },
  ) => void;
};

interface TelemetryProviderProps {
  children: ReactNode;
  clarityProjectId?: string;
  postHogKey?: string;
  postHogHost?: string;
}

export function TelemetryProvider({
  children,
  clarityProjectId,
  postHogKey,
  postHogHost,
}: TelemetryProviderProps) {
  const telemetryEnabled = isTelemetryEnabled();

  useEffect(() => {
    // Never send analytics from non-production environments.
    if (!telemetryEnabled) return;

    // Initialize Microsoft Clarity if project ID is provided
    if (clarityProjectId) {
      clarity.init(clarityProjectId);
      (window as unknown as ClarityWindow).clarity("consentv2", {
        ad_Storage: "granted",
        analytics_Storage: "granted",
      });
    }

    if (postHogKey) void loadPostHog(postHogKey, postHogHost);
  }, [clarityProjectId, postHogKey, postHogHost, telemetryEnabled]);

  return children;
}
