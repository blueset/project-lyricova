import { apiBaseUrl } from "@/utils/consts";
import type { Entry, Verse } from "@/frontendUtils/restTypes";
import { notFound } from "next/navigation";

export interface ScreensaverProps {
  entries: Entry[];
  verses: Verse[];
}

export async function getScreensaverData(
  searchParams: Record<string, string>,
): Promise<ScreensaverProps> {
  const params = new URLSearchParams(searchParams);
  const response = await fetch(
    `${apiBaseUrl}/entries/screensaver?${params.toString()}`,
    { cache: "no-store" },
  );
  if (response.status === 404) notFound();
  if (!response.ok) {
    throw new Error(`Failed to load screensaver entries (${response.status})`);
  }
  return response.json();
}
