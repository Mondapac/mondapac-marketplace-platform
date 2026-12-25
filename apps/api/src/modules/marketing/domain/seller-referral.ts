import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { FieldIssue } from './campaign';

// A shop that brings another shop (marketing plan PR 3.5): the terms the admin publishes, and the
// life of one referral. The reward itself (a lower commission, or an amount off it) is PR 3.6. One
// level only: who brought the referring shop is never asked. Pure.

// ---------------------------------------------------------------------------------------------
// The terms

/** Model 1: a lower commission rate for a time, saving at most `capMinor` (null: no limit). */
export interface ReferralRateReward {
  readonly rateBps: number;
  readonly months: number;
  readonly capMinor: bigint | null;
}
/** Model 2: an amount off the commission, to use within some months. */
export interface ReferralAmountReward {
  readonly amountMinor: bigint;
  readonly months: number;
}
/** What one side gets: either model, both or neither. */
export interface ReferralReward {
  readonly rate: ReferralRateReward | null;
  readonly amount: ReferralAmountReward | null;
}

export const RATE_STARTS = ['GOAL', 'APPROVAL'] as const;
/** When the new shop's lower rate starts: at its goal, or already at its approval. */
export type RateStart = (typeof RATE_STARTS)[number];

export interface SellerReferralTerms {
  /** Off: nobody new is invited. The referrals that exist go on by their own terms. */
  readonly open: boolean;
  /** What the new shop must sell, within `goalDays` after its approval. */
  readonly goalMinor: bigint;
  readonly goalDays: number;
  /** The most referrals one shop is rewarded for in a calendar year of the Market. */
  readonly yearlyLimit: number;
  readonly referrer: ReferralReward;
  readonly shop: ReferralReward;
  readonly shopRateStart: RateStart;
}

/** A published version; it never changes. */
export interface PublishedReferralTerms extends SellerReferralTerms {
  readonly id: Id<'SellerReferralTerms'>;
  /** 1, 2, 3, … within the Market. */
  readonly version: number;
  readonly currency: string;
  readonly publishedAt: Temporal.Instant;
  readonly publishedByAccountId: Id<'Account'>;
}

/** The keys of the terms as an admin sends them. */
export const REFERRAL_TERM_KEYS = [
  'open',
  'goalMinor',
  'goalDays',
  'yearlyLimit',
  'referrer',
  'shop',
  'shopRateStart',
] as const;

/** The largest amount of any term, in minor units; far above any real one. */
const MAX_AMOUNT = 100_000_000_000n;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads the terms of a request; every issue names its field. `maxRateBps`: the Market's rate. */
export function readTerms(
  raw: unknown,
  maxRateBps: number,
): { readonly terms: SellerReferralTerms } | { readonly issues: readonly FieldIssue[] } {
  const issues: FieldIssue[] = [];
  const input = isRecord(raw) ? raw : {};
  const refuse = (path: string, code: string) => void issues.push({ path, code });

  const integer = (value: unknown, path: string, min: number, max: number): number => {
    if (typeof value !== 'number' || !Number.isInteger(value)) refuse(path, 'type');
    else if (value < min || value > max) refuse(path, 'range');
    else return value;
    return min;
  };
  const amount = (value: unknown, path: string): bigint => {
    if (typeof value !== 'string' || !/^\d{1,15}$/.test(value)) refuse(path, 'type');
    else if (BigInt(value) < 1n || BigInt(value) > MAX_AMOUNT) refuse(path, 'range');
    else return BigInt(value);
    return 1n;
  };
  /** A closed object, or null; a missing one is an issue, so "no reward" is always said. */
  const part = (value: unknown, path: string, keys: readonly string[]) => {
    if (value === null) return null;
    if (!isRecord(value)) {
      refuse(path, 'type');
      return null;
    }
    const stray = Object.keys(value).some((key) => !keys.includes(key));
    if (stray) refuse(path, 'unknown-field');
    return value;
  };
  const reward = (value: unknown, path: string): ReferralReward => {
    const side = part(value, path, ['rate', 'amount']);
    if (side === null) {
      if (value === null) refuse(path, 'type');
      return { rate: null, amount: null };
    }
    const rate = part(side.rate, `${path}.rate`, ['rateBps', 'months', 'capMinor']);
    const off = part(side.amount, `${path}.amount`, ['amountMinor', 'months']);
    return {
      rate: rate && {
        rateBps: integer(rate.rateBps, `${path}.rate.rateBps`, 0, maxRateBps),
        months: integer(rate.months, `${path}.rate.months`, 1, 24),
        capMinor: rate.capMinor === null ? null : amount(rate.capMinor, `${path}.rate.capMinor`),
      },
      amount: off && {
        amountMinor: amount(off.amountMinor, `${path}.amount.amountMinor`),
        months: integer(off.months, `${path}.amount.months`, 1, 24),
      },
    };
  };

  if (typeof input.open !== 'boolean') refuse('open', 'type');
  const goalMinor = amount(input.goalMinor, 'goalMinor');
  const goalDays = integer(input.goalDays, 'goalDays', 7, 365);
  const yearlyLimit = integer(input.yearlyLimit, 'yearlyLimit', 1, 100);
  const referrer = reward(input.referrer, 'referrer');
  const shop = reward(input.shop, 'shop');
  const start = RATE_STARTS.find((one) => one === input.shopRateStart);
  if (start === undefined) refuse('shopRateStart', 'value');
  if (start === 'APPROVAL' && shop.rate === null) refuse('shopRateStart', 'needs-rate');
  if (issues.length > 0) return { issues };
  return {
    terms: {
      open: input.open === true,
      goalMinor,
      goalDays,
      yearlyLimit,
      referrer,
      shop,
      shopRateStart: start ?? 'GOAL',
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The invite code

/** 12 symbols of Crockford base32 (60 random bits): short enough to type at sign-up. */
export const REFERRAL_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const REFERRAL_CODE_LENGTH = 12;
const REFERRAL_CODE = /^[0-9A-HJKMNP-TV-Z]{12}$/;

/** A code as a person typed or a link carried it; null when it cannot be one. */
export function normalizeReferralCode(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 40) return null;
  const code = raw.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return REFERRAL_CODE.test(code) ? code : null;
}

export interface SellerReferralLink {
  readonly id: Id<'SellerReferralLink'>;
  readonly sellerId: Id<'Seller'>;
  readonly code: string;
  readonly createdByAccountId: Id<'Account'>;
  readonly createdAt: Temporal.Instant;
}

// ---------------------------------------------------------------------------------------------
// One referral

export const REFERRAL_STATUSES = [
  /** The new shop signed up with the code; an admin has not approved it yet. */
  'JOINED',
  /** Approved: it has until `goalEndsAt` to reach the goal. */
  'RUNNING',
  /** The goal is reached, and a person must look at it first. */
  'HELD',
  /** The goal is reached: both sides have earned their reward (`rewardState` says if it is given). */
  'REACHED',
  'EXPIRED',
  'REJECTED',
] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

/**
 * Doubts about who is behind the two shops. Only an admin settles one: a later comparison that finds
 * nothing (a shop that took another bank account, say) is no answer to it.
 */
export const IDENTITY_HOLD_REASONS = [
  'BUSINESS_UNKNOWN',
  'BANK_ACCOUNT_UNKNOWN',
  /** One of them took another bank account after the new shop joined, or waits after a change. */
  'BANK_ACCOUNT_CHANGED',
  /** The same phone, contact email or address in both approved files. */
  'OWNER_MAYBE_SAME',
  'OWNER_UNKNOWN',
] as const;
export type IdentityHoldReason = (typeof IDENTITY_HOLD_REASONS)[number];
/** Why a person must look at a referral (R16: what cannot be compared is never a silent yes). */
export const REFERRAL_HOLD_REASONS = [
  ...IDENTITY_HOLD_REASONS,
  'SHOP_NOT_SELLING',
  'REFERRER_NOT_SELLING',
] as const;
export type ReferralHoldReason = (typeof REFERRAL_HOLD_REASONS)[number];

/** Found by the check itself. */
export const REFERRAL_MATCH_REASONS = ['SAME_BUSINESS', 'SAME_BANK_ACCOUNT'] as const;
/** What an admin may give; the first two too, when they see what the check could not compare. */
export const REFERRAL_REJECT_REASONS = [
  ...REFERRAL_MATCH_REASONS,
  'SAME_OWNER',
  'FRAUD',
  'OTHER_SOURCE',
  'OTHER',
] as const;
export type ReferralRejectReason = (typeof REFERRAL_REJECT_REASONS)[number];

/** `CANCELLING`: closed, and what is left of its rewards still has to be taken back. */
export const REFERRAL_REWARD_STATES = ['NONE', 'GIVEN', 'CANCELLING', 'CANCELLED'] as const;
export type ReferralRewardState = (typeof REFERRAL_REWARD_STATES)[number];

/** The referring shop's reward counts as its `slot`-th of a calendar year of the Market. */
export interface ReferrerReward {
  readonly year: number;
  readonly slot: number;
}

/** The lowest free place of a year, or null when `limit` rewards are counted already. */
export function freeSlotOf(taken: readonly number[], limit: number): number | null {
  if (taken.length >= limit) return null;
  let slot = 1;
  while (taken.includes(slot)) slot += 1;
  return slot;
}

export interface SellerReferral {
  readonly id: Id<'SellerReferral'>;
  /** The new shop. */
  readonly sellerId: Id<'Seller'>;
  readonly referringSellerId: Id<'Seller'>;
  readonly linkId: Id<'SellerReferralLink'>;
  /** The terms of the day it joined; later versions never touch it. */
  readonly termsVersion: number;
  readonly status: ReferralStatus;
  readonly joinedAt: Temporal.Instant;
  readonly approvedAt: Temporal.Instant | null;
  readonly goalEndsAt: Temporal.Instant | null;
  /** The delivered and released sales, as last read. */
  readonly countedMinor: bigint;
  readonly countedAt: Temporal.Instant | null;
  readonly goalReachedAt: Temporal.Instant | null;
  readonly holdReasons: readonly ReferralHoldReason[];
  /** The doubts that wait for an admin, also while the goal is lost again. Never with REACHED. */
  readonly identityHolds: readonly IdentityHoldReason[];
  readonly rejectReason: ReferralRejectReason | null;
  /** Null until the goal, and also after it when the referring shop had used its yearly limit. */
  readonly referrerReward: ReferrerReward | null;
  readonly rewardState: ReferralRewardState;
  /**
   * Set right before a reward is given and cleared once that is written down: a run that stopped in
   * between is finished by the next one, whatever changed since, so no reward is ever unknown here.
   */
  readonly givingSince: Temporal.Instant | null;
  /** When the new shop's lower rate started before the goal (`shopRateStart` APPROVAL). */
  readonly earlyRateAt: Temporal.Instant | null;
  readonly decidedAt: Temporal.Instant | null;
  /** Null when the check decided it. */
  readonly decidedByAccountId: Id<'Account'> | null;
  readonly version: number;
}

/** A sign-up that no admin approved for this long is not waited for any more. */
export const REFERRAL_APPROVAL_WAIT_DAYS = 365;

/**
 * A delivery is written to the ledger a little after it happened (later still after a fault), so a
 * referral ends only this many days after its time. What counts is still what was delivered in time.
 */
export const REFERRAL_LATE_DAYS = 7;
/** How old the last whole check of a held referral may be when an admin approves it. */
export const REFERRAL_CHECK_FRESH_HOURS = 24;

/**
 * Whether an admin may still close it. Also one whose reward was given, or whose time is over (it
 * may have an early rate): what is left of the rewards ends then.
 */
export const canReject = (status: ReferralStatus): boolean => status !== 'REJECTED';

/** Whether closing it takes a reward away. */
export const hasReward = (referral: SellerReferral): boolean =>
  referral.rewardState === 'GIVEN' ||
  referral.earlyRateAt !== null ||
  referral.givingSince !== null;

/** One part of what a referral gives. */
export type ReferralGrant =
  | ({
      readonly part: 'REFERRER_RATE' | 'SHOP_RATE';
      readonly sellerId: Id<'Seller'>;
    } & ReferralRateReward)
  | ({
      readonly part: 'REFERRER_AMOUNT' | 'SHOP_AMOUNT';
      readonly sellerId: Id<'Seller'>;
    } & ReferralAmountReward);

/** What a reached referral gives; the referring shop nothing over its yearly limit. */
export function grantsOf(
  { sellerId, referringSellerId, referrerReward }: SellerReferral,
  { referrer, shop }: SellerReferralTerms,
): readonly ReferralGrant[] {
  const grants: ReferralGrant[] = [];
  if (referrerReward !== null) {
    const to = referringSellerId;
    if (referrer.rate) grants.push({ part: 'REFERRER_RATE', sellerId: to, ...referrer.rate });
    if (referrer.amount) grants.push({ part: 'REFERRER_AMOUNT', sellerId: to, ...referrer.amount });
  }
  if (shop.rate) grants.push({ part: 'SHOP_RATE', sellerId, ...shop.rate });
  if (shop.amount) grants.push({ part: 'SHOP_AMOUNT', sellerId, ...shop.amount });
  return grants;
}

/** The lower rate the new shop has from its approval on; null when it starts at the goal. */
export function earlyGrantOf(
  { sellerId }: SellerReferral,
  { shop, shopRateStart }: SellerReferralTerms,
): ReferralGrant | null {
  return shopRateStart === 'APPROVAL' && shop.rate
    ? { part: 'SHOP_RATE', sellerId, ...shop.rate }
    : null;
}

/** `days` calendar days after an instant, in the Market's zone. */
export const daysAfter = (
  from: Temporal.Instant,
  days: number,
  timeZone: string,
): Temporal.Instant => from.toZonedDateTimeISO(timeZone).add({ days }).toInstant();

/** What the comparisons of the two shops said. */
export type ReferralMatch = 'same' | 'different' | 'unknown';
export interface ReferralFacts {
  readonly business: ReferralMatch;
  readonly bankAccount: ReferralMatch;
  readonly bankAccountChanged: boolean;
  readonly owner: ReferralMatch;
  readonly shopSells: boolean;
  readonly referrerSells: boolean;
}

export type ReferralVerdict =
  | { readonly status: 'REACHED' }
  | {
      readonly status: 'HELD';
      readonly holdReasons: readonly ReferralHoldReason[];
      readonly identityHolds: readonly IdentityHoldReason[];
    }
  | { readonly status: 'REJECTED'; readonly rejectReason: ReferralRejectReason };

/** What becomes of a referral whose goal is reached. `waiting`: the doubts an admin has not settled. */
export function verdictOf(
  facts: ReferralFacts,
  waiting: readonly IdentityHoldReason[],
): ReferralVerdict {
  if (facts.business === 'same') return { status: 'REJECTED', rejectReason: 'SAME_BUSINESS' };
  if (facts.bankAccount === 'same') {
    return { status: 'REJECTED', rejectReason: 'SAME_BANK_ACCOUNT' };
  }
  const doubts: Readonly<Record<IdentityHoldReason, boolean>> = {
    BUSINESS_UNKNOWN: facts.business === 'unknown',
    BANK_ACCOUNT_UNKNOWN: facts.bankAccount === 'unknown',
    BANK_ACCOUNT_CHANGED: facts.bankAccountChanged,
    OWNER_MAYBE_SAME: facts.owner === 'same',
    OWNER_UNKNOWN: facts.owner === 'unknown',
  };
  const identityHolds = IDENTITY_HOLD_REASONS.filter(
    (reason) => doubts[reason] || waiting.includes(reason),
  );
  const holdReasons: ReferralHoldReason[] = [...identityHolds];
  if (!facts.shopSells) holdReasons.push('SHOP_NOT_SELLING');
  if (!facts.referrerSells) holdReasons.push('REFERRER_NOT_SELLING');
  return holdReasons.length > 0
    ? { status: 'HELD', holdReasons, identityHolds }
    : { status: 'REACHED' };
}

/**
 * The comparison right before a reward is given. What an admin approved (`approved`) is settled, but
 * a bank account changed since then is news: the caller compares changes from that moment on.
 */
export function verdictBeforeGiving(
  facts: ReferralFacts,
  approved: readonly ReferralHoldReason[],
): ReferralVerdict {
  const verdict = verdictOf(facts, []);
  if (verdict.status !== 'HELD') return verdict;
  const isNew = (reason: ReferralHoldReason) =>
    reason === 'BANK_ACCOUNT_CHANGED' || !approved.includes(reason);
  // Held again, the admin sees every doubt, not only the new one.
  return verdict.holdReasons.some(isNew) ? verdict : { status: 'REACHED' };
}

/**
 * What the two shops are told; the referring one never why, how much the other sold, or its name.
 * `waiting`: Mondapac has to do something first. It is one word for a sign-up nobody approved yet,
 * the last count after the time is over, and one an admin looks at, so none of them can be told
 * from the others.
 */
export const REFERRAL_PROGRESS = ['waiting', 'on-the-way', 'reached', 'ended'] as const;
export type ReferralProgress = (typeof REFERRAL_PROGRESS)[number];
export function progressOf(
  {
    status,
    rewardState,
    goalEndsAt,
  }: Pick<SellerReferral, 'status' | 'rewardState' | 'goalEndsAt'>,
  now: Temporal.Instant,
): ReferralProgress {
  const running =
    goalEndsAt !== null && goalEndsAt.epochMilliseconds <= now.epochMilliseconds
      ? 'waiting'
      : 'on-the-way';
  switch (status) {
    case 'JOINED':
      return 'waiting';
    // One an admin looks at must not look different: `reached` is said once the reward is given.
    case 'RUNNING':
    case 'HELD':
      return running;
    case 'REACHED':
      return rewardState === 'GIVEN' ? 'reached' : running;
    case 'EXPIRED':
    case 'REJECTED':
      return 'ended';
  }
}
