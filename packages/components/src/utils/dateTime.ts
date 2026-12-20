import { addMinutes } from "date-fns";

/** Keep the original occurrence of a repeated wall time when both offsets are valid. */
export function preserveRepeatedTime(date: Date, reference?: Date): Date {
  if (!reference) return date;
  const offset = reference.getTimezoneOffset();
  const difference = offset - date.getTimezoneOffset();
  if (difference === 0) return date;

  const alternate = addMinutes(date, difference);
  return alternate.getTimezoneOffset() === offset ? alternate : date;
}
