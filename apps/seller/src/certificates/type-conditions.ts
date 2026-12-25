import type { CertificateActivities, CertificateSummary, CertificateTypeOption } from './types.ts';

// The pure half of "Available to you" and the requirements page: what a type always asks for, who
// can apply, and which types a seller is offered.

/** What every certificate of a type gives, before the requirements an admin adds. */
export type FixedRow = 'declaration' | 'issuer' | 'document' | 'number' | 'issue-date' | 'expiry';

/** The same rows, in the same order, as the admin's "Preview as seller" (`fixedRows`). */
export function fixedRowsOf(type: CertificateTypeOption): readonly FixedRow[] {
  const self = type.verificationMode === 'SELF_DECLARATION';
  const rows: FixedRow[] = self ? ['declaration'] : [];
  if (!self && type.requiresIssuerRegistry) rows.push('issuer');
  if (type.requiresDocument) rows.push('document');
  if (!self) rows.push('number');
  // The longest validity counts from the issue date, so the API then asks for it.
  if (!self && type.requiresExpiry && (type.maxValidityMonths ?? null) !== null) {
    rows.push('issue-date');
  }
  if (type.requiresExpiry) rows.push('expiry');
  return rows;
}

/** Only some business activities can apply for the type. */
export const isLimited = (type: CertificateTypeOption): boolean =>
  (type.eligibleActivityIds ?? []).length > 0;

/** The API's answer for this seller; `unknown` still lets them start, and the submit checks. */
export const isClosedToSeller = (type: CertificateTypeOption): boolean =>
  type.eligibility === 'not-eligible';

/** The names of the activities that can apply; one that is no longer offered has none. */
export const activityNamesOf = (
  type: CertificateTypeOption,
  activities: CertificateActivities,
): readonly string[] =>
  (type.eligibleActivityIds ?? []).flatMap((id) => activities.names[id] ?? []);

/** The types a seller can apply for now: open to their activity, and without an open certificate. */
export const availableTypes = (
  types: readonly CertificateTypeOption[],
  blocking: ReadonlyMap<string, CertificateSummary>,
): readonly CertificateTypeOption[] =>
  types.filter((type) => !blocking.has(type.code) && !isClosedToSeller(type));
