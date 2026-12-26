import type { ZoneState } from './types.ts';

/**
 * The place an IANA zone is named after ("Brisbane"), for "Brisbane time": the words of `Intl` name
 * several zones alike, and the id itself is not for people. The place stays in Latin letters in
 * every language, as the ids do.
 */
export function placeOfZone(zoneId: string): string {
  return (zoneId.split('/').at(-1) ?? zoneId).replaceAll('_', ' ');
}

/** The browser's own zone: an untrusted hint the API applies only where nobody set a zone yet. */
export function browserZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * The zone an address save will leave, in the order of the API's `zoneAfterAddressSave`: the zone
 * somebody chose while it is on the region's list, else the browser's, else the one saved before,
 * else the region's first. Null when the region has no zone.
 */
export function expectedZone(
  saved: ZoneState | null,
  choices: readonly string[],
  hint: string | null,
): string | null {
  const kept =
    saved !== null && choices.includes(saved.operatingTimezone) ? saved.operatingTimezone : null;
  const chosen = saved !== null && ['seller', 'admin'].includes(saved.timezoneSource) ? kept : null;
  if (chosen !== null) return chosen;
  if (hint !== null && choices.includes(hint)) return hint;
  return (saved?.timezoneSource === 'default' ? null : kept) ?? choices[0] ?? null;
}
