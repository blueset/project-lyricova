import { getScreensaverData } from "../screensaverData";
import MarcacosScreensaver from "./screensaver";

export const metadata = {
  title: "Marcacos",
};

export default async function Screensaver({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const { entries, verses } = await getScreensaverData(await searchParams);
  const playable = verses.filter(({ text }) => text.trim());
  if (!playable.length) return <p>No verses to display.</p>;
  return <MarcacosScreensaver entries={entries} verses={playable} />;
}
