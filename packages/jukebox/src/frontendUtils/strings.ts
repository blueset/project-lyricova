function padLeft(number: number, places: number): string {
  return String(number).padStart(places, "0");
}

export function formatTime(value: number): string {
  if (Number.isNaN(value)) {
    return "‒‒:‒‒";
  }
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60);
  return `${padLeft(minutes, 2)}:${padLeft(seconds, 2)}`;
}

export function formatLyricsTimestamp(value?: number): string {
  if (value === undefined || !Number.isFinite(value)) return "N/A";
  const seconds = Math.trunc(value);
  const hours = Math.floor(Math.abs(seconds) / 3600);
  return `${seconds < 0 ? "-" : ""}${padLeft(hours, 2)}:${formatTime(Math.abs(seconds) % 3600)}`;
}
