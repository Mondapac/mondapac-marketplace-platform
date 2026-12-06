import { err, isLanguageCode, ok, type Result } from '@mondapac/shared-kernel';

/**
 * The shape of a language a buyer can keep on the profile: a bare language code (`fa`), never a
 * region tag (ADR-0057 decision 3). Which codes are allowed is the Market's choice: the use case
 * asks the languages module for the published ones (phase 3 of the language module replaced the
 * hard-coded list that stood here).
 */
export type CustomerLanguageInvalid = { readonly code: 'customer-language.invalid' };

/** A bare language code, or null for "no choice" (the Market's default language). */
export function parseCustomerLanguage(
  raw: unknown,
): Result<string | null, CustomerLanguageInvalid> {
  if (raw === null) return ok(null);
  if (typeof raw !== 'string' || !isLanguageCode(raw)) {
    return err({ code: 'customer-language.invalid' });
  }
  return ok(raw);
}
