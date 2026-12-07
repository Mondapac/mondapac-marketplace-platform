/** The longest admin reason, in characters (the CHECKs of the migration). */
export const REASON_MAX_LENGTH = 500;

/**
 * An admin's reason (a seller's plan change, an override): 1 to 500 characters after trimming,
 * without control characters other than tab and line feed and without bidi marks (as the languages
 * module's turn-off reason). Null when it does not qualify.
 */
export function parseReason(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text.length === 0 || [...text].length > REASON_MAX_LENGTH) return null;
  if (/[^\P{Cc}\t\n]|[‎‏؜‪-‮⁦-⁩]/u.test(text)) return null;
  return text;
}
