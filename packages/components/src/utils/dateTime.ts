export const temporal =
  globalThis.Temporal ?? (await import("temporal-polyfill")).Temporal;

export function zonedTime(
  date: Date,
  timeZone = temporal.Now.timeZoneId(),
): Temporal.ZonedDateTime {
  return temporal.Instant.fromEpochMilliseconds(
    date.getTime(),
  ).toZonedDateTimeISO(timeZone);
}

/** Keep the existing occurrence of a repeated hour, but never shift a gap to another time. */
export function editZonedTime(
  current: Temporal.ZonedDateTime,
  fields: Temporal.PartialTemporalLike<Temporal.DateTimeLikeObject>,
) {
  try {
    return current.with(fields, {
      offset: "prefer",
      disambiguation: "reject",
      overflow: "reject",
    });
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

export function inputTime(
  fields: Temporal.DateTimeLikeObject,
  reference?: Date,
  timeZone = temporal.Now.timeZoneId(),
) {
  if (reference) return editZonedTime(zonedTime(reference, timeZone), fields);

  // A new value has no offset to prefer. Pick the earlier occurrence of
  // a repeated time, and reject any skipped time that would be shifted.
  const wall = temporal.PlainDateTime.from(fields, { overflow: "reject" });
  const zoned = wall.toZonedDateTime(timeZone, { disambiguation: "earlier" });
  return zoned.toPlainDateTime().equals(wall) ? zoned : undefined;
}

export function clampTime(
  value: Temporal.ZonedDateTime,
  min?: Temporal.ZonedDateTime,
  max?: Temporal.ZonedDateTime,
) {
  if (min && value.epochMilliseconds < min.epochMilliseconds) return min;
  if (max && value.epochMilliseconds > max.epochMilliseconds) return max;
  return value;
}

export function timeSlot(
  current: Temporal.ZonedDateTime,
  unit: "hour" | "minute" | "second" | "period",
  amount: number,
  min?: Temporal.ZonedDateTime,
  max?: Temporal.ZonedDateTime,
) {
  const fields =
    unit === "period"
      ? { hour: (current.hour % 12) + amount * 12 }
      : { [unit]: amount };
  const candidate = editZonedTime(current, fields);
  if (!candidate) return undefined;
  const bounded = clampTime(candidate, min, max);
  if (bounded === candidate) return candidate;

  // A boundary may adjust the smaller fields but must stay in the selected
  // wall-clock slot. Half days split at local noon, even on a 23-hour day.
  const slot = (date: Temporal.ZonedDateTime) =>
    date.toPlainDateTime().round({
      smallestUnit: unit === "period" ? "hour" : unit,
      roundingIncrement: unit === "period" ? 12 : 1,
      roundingMode: "floor",
    });
  return slot(candidate).equals(slot(bounded)) ? bounded : undefined;
}
