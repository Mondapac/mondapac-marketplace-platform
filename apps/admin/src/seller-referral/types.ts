// What the panel reads of the shop referral routes (apps/api marketing, marketing plan PR 3.7): the
// published terms, the cost check, and the list of referrals with those that wait for a person.
// Amounts are digit strings of minor units; instants are ISO strings.

export const SELLER_REFERRAL_VIEW = 'marketing.seller-referral.view';
/** Publishes the terms and decides a referral, with a fresh two-step code (protected). */
export const SELLER_REFERRAL_MANAGE = 'marketing.seller-referral.manage';

export const SELLER_REFERRAL_HREF = '/seller-referral';
/** The tabs of the page; `?tab=` names one. */
export const SELLER_REFERRAL_TABS = ['rewards', 'referrals', 'review'] as const;
export type SellerReferralTab = (typeof SELLER_REFERRAL_TABS)[number];
export const TERMS_PATH = 'marketing/admin/seller-referral-terms';
/** The list route; its counts and its file are below it. */
export const SELLER_REFERRAL_LIST_PATH = 'marketing/admin/seller-referral-list';
/** One referral and its decision. */
export const SELLER_REFERRALS_PATH = 'marketing/admin/seller-referrals';
export const SELLER_REFERRALS_SAVED_KEY = 'admin.marketing.seller-referrals';

/** The shop that invites and the new shop. */
export const PARTIES = ['referrer', 'shop'] as const;
export type Party = (typeof PARTIES)[number];

export interface RateReward {
  readonly rateBps: number;
  readonly months: number;
  /** The most it can save; null for no limit. */
  readonly capMinor: string | null;
}
export interface AmountReward {
  readonly amountMinor: string;
  /** To use within these months. */
  readonly months: number;
}
export interface CommissionReward {
  readonly rate: RateReward | null;
  readonly amount: AmountReward | null;
}
export const RATE_STARTS = ['GOAL', 'APPROVAL'] as const;
export type RateStart = (typeof RATE_STARTS)[number];

/** What one published version says, and what the form sends. */
export interface SellerTermsDraft {
  /** Off: no new shop is invited; the others go on. */
  readonly open: boolean;
  readonly goalMinor: string;
  readonly goalDays: number;
  readonly yearlyLimit: number;
  readonly referrer: CommissionReward;
  readonly shop: CommissionReward;
  readonly shopRateStart: RateStart;
}
export interface SellerTerms extends SellerTermsDraft {
  readonly version: number;
  readonly currency: string;
  readonly publishedAt: string;
}
export interface SellerProgram {
  readonly currency: string;
  /** False: this Market does not let shops invite shops; everything is read only. */
  readonly enabled: boolean;
  /** False while the Market's tax answer is open: rewards wait. */
  readonly rewardsAllowed: boolean;
  /** The commission rate of the Market; a reward's rate is never above it. */
  readonly maxRateBps: number | null;
  /** Newest first; the first is in force. */
  readonly versions: readonly SellerTerms[];
}
/** The limits of the API. */
export const LIMITS = {
  goalDays: [7, 365],
  yearlyLimit: [1, 100],
  months: [1, 24],
} as const;

export const COST_PARTS = ['REFERRER_RATE', 'REFERRER_AMOUNT', 'SHOP_RATE', 'SHOP_AMOUNT'] as const;
export const COST_FINDINGS = [
  'NO_REWARD',
  'NO_LIMIT',
  'RATE_NOT_LOWER',
  'MORE_THAN_LEFT',
  'BEFORE_GOAL',
] as const;
export interface SellerCostCheck {
  readonly currency: string;
  readonly lines: readonly {
    readonly part: (typeof COST_PARTS)[number];
    /** Null: no limit. */
    readonly mostMinor: string | null;
  }[];
  readonly totalMinor: string | null;
  /** What the goal's sales leave us; can be below zero, null when the Market does not say. */
  readonly leftMinor: string | null;
  readonly findings: readonly (typeof COST_FINDINGS)[number][];
}

export const SELLER_REFERRAL_STATUSES = [
  'JOINED',
  'RUNNING',
  'HELD',
  'REACHED',
  'EXPIRED',
  'REJECTED',
] as const;
export type SellerReferralStatus = (typeof SELLER_REFERRAL_STATUSES)[number];
export const HELD_FOR = [
  'BUSINESS_UNKNOWN',
  'BANK_ACCOUNT_UNKNOWN',
  'BANK_ACCOUNT_CHANGED',
  'OWNER_MAYBE_SAME',
  'OWNER_UNKNOWN',
  'SHOP_NOT_SELLING',
  'REFERRER_NOT_SELLING',
] as const;
export type HeldFor = (typeof HELD_FOR)[number];
export const CLOSED_FOR = [
  'SAME_BUSINESS',
  'SAME_BANK_ACCOUNT',
  'SAME_OWNER',
  'FRAUD',
  'OTHER_SOURCE',
  'OTHER',
] as const;
export type ClosedFor = (typeof CLOSED_FOR)[number];
export const REWARD_STATES = ['NONE', 'GIVEN', 'CANCELLING', 'CANCELLED'] as const;
export type RewardState = (typeof REWARD_STATES)[number];

export interface SellerReferral {
  readonly id: string;
  /** The new shop. */
  readonly sellerId: string;
  readonly referringSellerId: string;
  readonly status: SellerReferralStatus;
  readonly joinedAt: string;
  readonly approvedAt: string | null;
  readonly goalEndsAt: string | null;
  /** The delivered sales that count, as last read. */
  readonly countedMinor: string;
  readonly countedAt: string | null;
  readonly goalReachedAt: string | null;
  readonly holdReasons: readonly HeldFor[];
  readonly rejectReason: ClosedFor | null;
  /** False also when the inviting shop had used its yearly limit. */
  readonly referrerRewarded: boolean;
  readonly rewardState: RewardState;
  /** When the new shop's lower rate started before the goal. */
  readonly earlyRateAt: string | null;
  readonly decidedAt: string | null;
  /** Null when the check decided it. */
  readonly decidedByAccountId: string | null;
  readonly version: number;
  readonly terms: SellerTerms;
}
export interface SellerReferralRow extends SellerReferral {
  /** The store names; null when they are not known now, and for a shop that is not approved yet. */
  readonly shopName: string | null;
  readonly referringShopName: string | null;
}
/** How many referrals each tab holds. */
export type SellerReferralCounts = Readonly<Record<string, number>>;

/** An approval needs a comparison of the two shops that is not older than this (as the API has it). */
const CHECK_FRESH_MS = 24 * 60 * 60 * 1000;
export const isCheckFresh = ({ countedAt }: SellerReferral, now: number): boolean =>
  countedAt !== null && now - Date.parse(countedAt) < CHECK_FRESH_MS;
/** Closing it takes a reward away. */
export const hasReward = ({ rewardState, earlyRateAt }: SellerReferral): boolean =>
  rewardState === 'GIVEN' || earlyRateAt !== null;
