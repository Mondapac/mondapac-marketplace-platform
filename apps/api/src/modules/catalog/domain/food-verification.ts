import type { Id, MarketId, Temporal } from '@mondapac/shared-kernel';
import { FOOD_FACTS_HASH } from './diet-review';

/**
 * The "last verified" date of a product's food facts (diet and allergen plan section 15b, DA2 part
 * 4): when someone last stood behind them. Publishing changed facts verifies them (the seller
 * signed the label statement on submit) and starts the year again; the same facts published again
 * keep their date. Once a year the seller is asked "Still correct?" and confirms the facts the
 * product shows now, which sets the date again. Codes and dates only: never a food value.
 */

/** Facts older than this are due for the seller's confirmation (plan 15b: once a year). */
export const FOOD_FACTS_CONFIRM_EVERY_DAYS = 365;

/** Who last verified the facts: a publish of changed facts, or a confirmation. */
export const FOOD_VERIFICATION_SOURCES = ['publish', 'confirm'] as const;
export type FoodVerificationSource = (typeof FOOD_VERIFICATION_SOURCES)[number];

export interface FoodVerificationState {
  readonly marketId: MarketId;
  readonly productId: Id<'Product'>;
  /** The fingerprint of the facts verified (`foodFactsHashOf`). */
  readonly factsHash: string;
  readonly verifiedAt: Temporal.Instant;
  readonly source: FoodVerificationSource;
  /** The confirming account; null for a publish. */
  readonly accountId: Id<'Account'> | null;
  /** When the yearly reminder for this verification went out; null until then. */
  readonly remindedAt: Temporal.Instant | null;
  readonly version: number;
}

/** When the verification is due for the yearly confirmation. */
export function foodVerificationDueAt(verifiedAt: Temporal.Instant): Temporal.Instant {
  return verifiedAt.add({ hours: FOOD_FACTS_CONFIRM_EVERY_DAYS * 24 });
}

/**
 * The verification after `facts` were published: unchanged when the same facts are verified
 * already; else verified now by the publish (the reminder starts over). Null `current` is a first
 * publish.
 */
export function verifiedByPublish(
  current: FoodVerificationState | null,
  input: {
    readonly marketId: MarketId;
    readonly productId: Id<'Product'>;
    readonly factsHash: string;
    readonly now: Temporal.Instant;
  },
): FoodVerificationState | null {
  if (!FOOD_FACTS_HASH.test(input.factsHash)) throw new Error('verifiedByPublish: bad hash');
  if (current !== null && current.factsHash === input.factsHash) return null;
  return {
    marketId: input.marketId,
    productId: input.productId,
    factsHash: input.factsHash,
    verifiedAt: input.now,
    source: 'publish',
    accountId: null,
    remindedAt: null,
    version: current === null ? 1 : current.version + 1,
  };
}

/** The verification after an account confirmed the facts the product shows now. */
export function verifiedByConfirm(
  current: FoodVerificationState | null,
  input: {
    readonly marketId: MarketId;
    readonly productId: Id<'Product'>;
    readonly factsHash: string;
    readonly accountId: Id<'Account'>;
    readonly now: Temporal.Instant;
  },
): FoodVerificationState {
  if (!FOOD_FACTS_HASH.test(input.factsHash)) throw new Error('verifiedByConfirm: bad hash');
  return {
    marketId: input.marketId,
    productId: input.productId,
    factsHash: input.factsHash,
    verifiedAt: input.now,
    source: 'confirm',
    accountId: input.accountId,
    remindedAt: null,
    version: current === null ? 1 : current.version + 1,
  };
}

/**
 * The verification once its yearly reminder went out (`reminded_at` set; once per verification:
 * a publish of changed facts or a confirmation clears it). Throws when it is not due yet or was
 * reminded already: the caller's scan only lists due, unreminded rows.
 */
export function remindedNow(
  current: FoodVerificationState,
  now: Temporal.Instant,
): FoodVerificationState {
  if (current.remindedAt !== null) throw new Error('remindedNow: reminded already');
  if (foodVerificationDueAt(current.verifiedAt).epochMilliseconds > now.epochMilliseconds) {
    throw new Error('remindedNow: not due yet');
  }
  return { ...current, remindedAt: now, version: current.version + 1 };
}
