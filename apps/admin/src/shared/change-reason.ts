/** The length of the reason an admin gives with a change of a setting, as the API takes it. */
export const CHANGE_REASON_MIN = 10;
export const CHANGE_REASON_MAX = 300;

/** The reason with its spaces tidied, or null while it is too short or too long. */
export function changeReasonOf(typed: string): string | null {
  const reason = typed.replace(/\s+/g, ' ').trim();
  const { length } = [...reason];
  return length < CHANGE_REASON_MIN || length > CHANGE_REASON_MAX ? null : reason;
}

/** A whole number as typed, from `min` to `max`; null when it is not one. */
export function wholeNumberOf(typed: string, min: number, max: number): number | null {
  if (!/^[0-9]{1,6}$/.test(typed.trim())) return null;
  const value = Number(typed.trim());
  return value >= min && value <= max ? value : null;
}
