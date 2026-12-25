import type { ApiFailure } from '../api/client.ts';
import {
  typeName,
  type CertificateSummary,
  type CertificateTypeOption,
} from '../certificates/types.ts';

// The pure half of the "Badges" card of the offer page (certificate badges on an offer).

/** A badge the seller may ask for: a type with a certificate in force. */
export interface BadgeChoice {
  readonly typeCode: string;
  readonly name: string;
}

/** A badge the seller has nothing in force for yet. */
export interface BadgeToEarn extends BadgeChoice {
  /** The seller declares it themselves; no certificate from an issuer is asked for. */
  readonly selfDeclared: boolean;
}

/** Statuses that mean a certificate is approved (and so may carry a badge); the API decides anyway. */
const IN_FORCE: ReadonlySet<string> = new Set([
  'approved',
  'approved-expiring',
  'approved-renewal-pending',
  'approved-renewal-changes-needed',
]);

/**
 * The types the seller holds an approved certificate for and the offer does not carry yet, each
 * once. `names` maps a type code to its name in the panel's language.
 */
export function badgeChoicesOf(
  certificates: readonly CertificateSummary[],
  carried: readonly string[],
  names: ReadonlyMap<string, string>,
): readonly BadgeChoice[] {
  const seen = new Set(carried);
  const choices: BadgeChoice[] = [];
  for (const certificate of certificates) {
    if (!IN_FORCE.has(certificate.status) || seen.has(certificate.typeCode)) continue;
    seen.add(certificate.typeCode);
    choices.push({
      typeCode: certificate.typeCode,
      name: names.get(certificate.typeCode) ?? certificate.typeCode,
    });
  }
  return choices;
}

/**
 * The badges the seller needs a certificate or their own declaration for first: every open type without one in force, which
 * the offer does not carry and the seller's business activity allows. Each links to its
 * requirements.
 */
export function badgesToEarnOf(
  types: readonly CertificateTypeOption[],
  certificates: readonly CertificateSummary[],
  carried: readonly string[],
  locale: string,
): readonly BadgeToEarn[] {
  const held = new Set([
    ...carried,
    ...certificates.filter((row) => IN_FORCE.has(row.status)).map((row) => row.typeCode),
  ]);
  return types
    .filter((type) => !held.has(type.code) && type.eligibility !== 'not-eligible')
    .map((type) => ({
      typeCode: type.code,
      name: typeName(type.names, type.code, locale),
      selfDeclared: type.verificationMode === 'SELF_DECLARATION',
    }));
}

const BY_CODE: Readonly<Record<string, string>> = {
  'claim.tag-not-allowed': 'not-allowed',
  'claim.check-unavailable': 'unavailable',
  'tag.exists': 'exists',
  'tag.product-not-published': 'product-not-published',
  'tag.type-unknown': 'type-unknown',
  'tag.suspended': 'suspended',
  'tag.not-found': 'not-found',
  'tag.not-removable': 'not-removable',
  'tag.not-suspended': 'not-suspended',
  'offer.change-pending': 'change-pending',
  'offer.handling-missing': 'handling-missing',
  'offer.not-found': 'not-found',
  'conflict.stale': 'stale',
  'conflict.retry': 'stale',
  'seller.not-eligible': 'not-eligible',
  'request.throttled': 'throttled',
  'access.denied': 'denied',
  'request.csrf': 'csrf',
};

/** The message key (under `catalog.badges.error`) of a refused add, remove or sell-without. */
export function badgeErrorOf(failure: ApiFailure): string {
  const named = BY_CODE[failure.code];
  if (named !== undefined) return `catalog.badges.error.${named}`;
  if (failure.status === 503 || failure.status === 0) return 'catalog.badges.error.unavailable';
  return 'catalog.badges.error.unknown';
}
