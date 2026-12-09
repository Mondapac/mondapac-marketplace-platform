import type { Temporal } from '@mondapac/shared-kernel';

/**
 * The kinds of `pricing.write_rate_counters`: the closed CHECK list of the migration, so a new
 * kind is a migration. Sorted, which is also the order in which a unit takes them, so two units
 * never wait on each other in a cycle.
 */
export const WRITE_RATE_COUNTER_KINDS = [
  'preview-reference.account.day',
  'preview-reference.account.minute',
  'preview-reference.seller.day',
  'preview.account.day',
  'preview.account.minute',
  'preview.seller.day',
  'typical.account.day',
  'typical.account.minute',
  'typical.seller.day',
  'write.account.day',
  'write.account.minute',
] as const;
export type WriteRateCounterKind = (typeof WRITE_RATE_COUNTER_KINDS)[number];

/** One limit: at most `limit` attempts per fixed window that starts at the first one. */
export interface WriteRateLimit {
  readonly kind: WriteRateCounterKind;
  readonly limit: number;
  readonly windowMinutes: number;
}

const DAY = 24 * 60;

/**
 * Price writes per seller account (pricing design 5.2, 8; the per-account limit on the write
 * routes, Hassan M2): 60 per minute and 1,000 per 24 hours, counted for every attempt that
 * reaches the use case with a valid input, refused or not. A seller who sets the prices of a
 * large Offer does one write per Variant, so the minute window leaves room for a normal screen.
 * The per-origin limit is the platform's `RateLimitGuard` on the route.
 */
export const PRICE_WRITE_LIMITS: readonly WriteRateLimit[] = Object.freeze([
  { kind: 'write.account.day', limit: 1000, windowMinutes: DAY },
  { kind: 'write.account.minute', limit: 60, windowMinutes: 1 },
]);

/**
 * Reads of the typical price range per seller account (offer page PR 9, Hassan): 20 per minute and
 * 200 per 24 hours. The page asks once per Offer view, so a normal session stays far below; a loop
 * that probes the range of many Variants does not. Counted for every attempt with a valid input,
 * before the Offer lookup, in kinds apart from the writes so a read never costs a write.
 */
export const TYPICAL_PRICE_LIMITS: readonly WriteRateLimit[] = Object.freeze([
  { kind: 'typical.account.day', limit: 200, windowMinutes: DAY },
  { kind: 'typical.account.minute', limit: 20, windowMinutes: 1 },
]);

/**
 * The same reads per SELLER, over all its accounts (Hassan, PR 1343 finding 2): inviting staff
 * accounts must not multiply the allowance. The counter row is keyed by the seller id in the
 * `actor_account_id` column (a plain uuid, no foreign key, C4); the kinds never meet an account id.
 */
export const TYPICAL_PRICE_SELLER_LIMITS: readonly WriteRateLimit[] = Object.freeze([
  { kind: 'typical.seller.day', limit: 400, windowMinutes: DAY },
]);

/**
 * Regular-price previews (seller assistant phase 1, PR 4a): a preview answers whether a price
 * would be accepted or held, and for a first price "held" means "outside the band around the
 * Variant's reference", so an unlimited preview would let a seller bisect the median of other
 * businesses' prices (design 12, ACCC). Counted per previewed LINE, not per request, in kinds
 * apart from the writes so previewing a page never costs the save that follows: 200 lines per
 * minute (four pages of 50) and 2,000 per 24 hours per account.
 */
export const PRICE_PREVIEW_LIMITS: readonly WriteRateLimit[] = Object.freeze([
  { kind: 'preview.account.day', limit: 2000, windowMinutes: DAY },
  { kind: 'preview.account.minute', limit: 200, windowMinutes: 1 },
]);

/** The same lines per SELLER over all its accounts, so staff accounts do not multiply it. */
export const PRICE_PREVIEW_SELLER_LIMITS: readonly WriteRateLimit[] = Object.freeze([
  { kind: 'preview.seller.day', limit: 4000, windowMinutes: DAY },
]);

/**
 * The preview lines that are measured against the Variant's reference (a first price, R4): only
 * these leak, and bisecting a band edge takes about 30 of them, so they are also counted here, in
 * the order of the typical-price read (Hassan, PR 1786): 200 per 24 hours per account and 400 per
 * seller. The minute window holds one page of a change set (50), so a seller staging new Offers
 * previews a page at once; the day windows are what bound a bisection.
 */
export const PRICE_PREVIEW_REFERENCE_LIMITS: readonly WriteRateLimit[] = Object.freeze([
  { kind: 'preview-reference.account.day', limit: 200, windowMinutes: DAY },
  { kind: 'preview-reference.account.minute', limit: 50, windowMinutes: 1 },
]);

export const PRICE_PREVIEW_REFERENCE_SELLER_LIMITS: readonly WriteRateLimit[] = Object.freeze([
  { kind: 'preview-reference.seller.day', limit: 400, windowMinutes: DAY },
]);

/** A counter as the reservation unit left it: this attempt is already counted. */
export interface WriteRateReservation {
  readonly kind: WriteRateCounterKind;
  readonly count: number;
  readonly windowStartedAt: Temporal.Instant;
}

export type WriteRateVerdict =
  { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number };

/**
 * The verdict on a reservation: refused when any counter holds more than its limit. Nothing is
 * released, so a refused attempt keeps its count. The announced wait is the longest rest of the
 * refusing windows, at least one second.
 */
export function writeRateVerdict(
  limits: readonly WriteRateLimit[],
  reserved: readonly WriteRateReservation[],
  now: Temporal.Instant,
): WriteRateVerdict {
  let wait = 0;
  for (const limit of limits) {
    const reservation = reserved.find((candidate) => candidate.kind === limit.kind);
    // A limit without its reservation is a fault of the store: never a pass.
    if (reservation === undefined) {
      throw new Error(`writeRateVerdict: no reservation of ${limit.kind}`);
    }
    if (reservation.count > limit.limit) {
      const ends = reservation.windowStartedAt.add({ minutes: limit.windowMinutes });
      const seconds = Math.ceil(now.until(ends).total({ unit: 'seconds' }));
      wait = Math.max(wait, seconds, 1);
    }
  }
  return wait === 0 ? { allowed: true } : { allowed: false, retryAfterSeconds: wait };
}

/** A window that started at or before this instant has ended and restarts. */
export function writeWindowRestartBefore(
  limit: WriteRateLimit,
  now: Temporal.Instant,
): Temporal.Instant {
  return now.subtract({ minutes: limit.windowMinutes });
}
