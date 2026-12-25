import { err, ok, type Result } from '@mondapac/shared-kernel';

export type PanelPreferencesInvalid = {
  readonly code: 'panel-preferences.invalid';
  readonly field: 'timezone' | 'locale';
};

/** The IANA zone ids this runtime knows, plus UTC (which the runtime list leaves out). */
const ZONES: ReadonlySet<string> = new Set([...Intl.supportedValuesOf('timeZone'), 'UTC']);

/**
 * A personal time zone: an IANA id this runtime knows, as written, or null for "no choice"
 * (the panel then keeps its own rule: an admin sees UTC, a seller the store's zone, ADR-0005).
 * Time zone and language are display preferences of the account; they are not personal data
 * worth hiding, but they are still only ever shown to their holder.
 */
export function parseTimezone(raw: unknown): Result<string | null, PanelPreferencesInvalid> {
  if (raw === null) return ok(null);
  if (typeof raw !== 'string' || !ZONES.has(raw)) {
    return err({ code: 'panel-preferences.invalid', field: 'timezone' });
  }
  return ok(raw);
}

/**
 * A panel language, or null for "no choice" (the panel is then in English). `allowed` is what the
 * panel offers now; `saved` is the holder's present choice, which stays valid while its language is
 * turned off: the panel shows English meanwhile, and a change of the time zone alone keeps the choice.
 */
export function parsePanelLanguage(
  raw: unknown,
  allowed: readonly string[],
  saved: string | null,
): Result<string | null, PanelPreferencesInvalid> {
  if (raw === null) return ok(null);
  if (typeof raw !== 'string' || !(raw === saved || allowed.includes(raw))) {
    return err({ code: 'panel-preferences.invalid', field: 'locale' });
  }
  return ok(raw);
}
