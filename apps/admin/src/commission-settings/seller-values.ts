import type { ApiFailure } from '../api/client.ts';
import type { Decision } from './change-parts.tsx';

// One seller's own value of a dated setting (ADR-0077): a payout term or the commission rate. The API
// answers both in the same form (apps/api commission-payouts seller-setting.dto.ts).

/** Null: the seller has no value of its own, so the general one holds. */
export type OwnNumber = number | null;

export interface NextSellerValue {
  readonly id: string;
  readonly number: OwnNumber;
  readonly startsAt: string;
  readonly cancellable: boolean;
  readonly sellerTold: boolean;
}

export interface SellerValue {
  readonly own: OwnNumber;
  /** The general value in force. */
  readonly market: number;
  readonly since: string | null;
  /** What a change follows: sent back with one. */
  readonly versionId: string | null;
  readonly next: NextSellerValue | null;
  /** A commission rate: the general one is higher or lower in some categories. */
  readonly categoriesDiffer?: boolean;
  /** The waiting change of the general value. */
  readonly marketNext: { readonly number: number; readonly startsAt: string } | null;
}

export interface SellerValueVersion extends Omit<Decision, 'name' | 'value'> {
  readonly number: OwnNumber;
}

export interface SellerValuePreview {
  readonly setting: string;
  readonly before: OwnNumber;
  readonly after: OwnNumber;
  /** What the seller really has, at the start and at each planned change of the general value. */
  readonly steps: readonly {
    readonly startsAt: string;
    readonly before: number;
    readonly after: number;
  }[];
  readonly direction: 'worse' | 'better' | 'neutral' | 'same';
  readonly noticeHours: number;
  readonly startsAt: string;
  readonly earliestDay: string;
  readonly tooEarly: boolean;
  /** A commission rate: the general one is higher or lower in some categories. */
  readonly categoriesDiffer?: boolean;
  /** What the two-step code is asked for. */
  readonly subject: string;
}

/** The general value at an instant to come: the one now, or the change planned before it. */
export const marketAt = (
  { market, marketNext }: Pick<SellerValue, 'market' | 'marketNext'>,
  at: string,
): number =>
  marketNext !== null && new Date(marketNext.startsAt) <= new Date(at) ? marketNext.number : market;

const BY_CODE: Readonly<Record<string, string>> = {
  'commission-payouts.seller-not-found': 'seller-not-found',
  'commission-payouts.version-conflict': 'changed',
  'commission-payouts.seller-setting-pending': 'pending',
  'commission-payouts.seller-setting-not-found': 'not-found',
  'commission-payouts.seller-setting-started': 'started',
  'commission-payouts.market-change-pending': 'general-pending',
  'commission-payouts.terms-unavailable': 'values-unavailable',
  'commission-payouts.rate-unavailable': 'values-unavailable',
  'validation.failed': 'invalid',
  'request.throttled': 'throttled',
  'request.csrf': 'csrf',
  'access.denied': 'denied',
};

/** The message key (under `payouts.seller.terms.error`) for a failed call about a seller's own value. */
export function sellerValueProblemOf({ code, status, details }: ApiFailure): string {
  if (code === 'validation.failed' && details?.fields?.some(({ path }) => path === 'startsOn')) {
    return 'start-invalid';
  }
  const named = BY_CODE[code];
  if (named !== undefined) return named;
  if (status === 403) return 'denied';
  return status === 503 || status === 0 ? 'unavailable' : 'unknown';
}

const OUTDATED: ReadonlySet<string> = new Set(['changed', 'pending', 'not-found', 'started']);

/** The card is out of date: it is read again before the admin tries once more. */
export const isValueOutdated = (problem: string | null): boolean =>
  problem !== null && OUTDATED.has(problem);
