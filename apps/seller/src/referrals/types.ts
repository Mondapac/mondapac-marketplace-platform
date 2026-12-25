// Answers of the marketing/seller referral routes (apps/api marketing/presentation/seller-referral.dto):
// one shop brings another. The other shop is only a number here: never its name, its sales or why it waits.

export const SELLER_REFERRAL_PERMISSION = 'marketing.own-seller-referral.manage';
export const REFER_SELLER_HREF = '/refer-a-seller';

/** What this shop brought: the terms in force, its code and the shops that joined. */
export const REFERRALS_PATH = 'marketing/seller/referrals';
/** Draws a new code; the old one stops working. No body. */
export const REFERRAL_LINK_PATH = 'marketing/seller/referrals/link';
/** How this shop does itself, when another shop brought it. */
export const OWN_REFERRAL_PATH = 'marketing/seller/referral';
/** Whether there is anything to see: the switch, open terms or a referral of the shop. */
export const REFERRAL_PROGRAM_PATH = 'marketing/seller/referral-program';

/** Amounts are minor units as digits. */
export interface ReferralSideReward {
  readonly rate: {
    readonly rateBps: number;
    readonly months: number;
    /** null: no limit. */
    readonly capMinor: string | null;
  } | null;
  readonly amount: { readonly amountMinor: string; readonly months: number } | null;
}

export interface ReferralTerms {
  readonly version: number;
  readonly currency: string;
  readonly goalMinor: string;
  readonly goalDays: number;
  readonly yearlyLimit: number;
  readonly referrer: ReferralSideReward;
  readonly shop: ReferralSideReward;
  /** When the new shop's lower rate starts. */
  readonly shopRateStart: 'GOAL' | 'APPROVAL';
}

export type ReferralProgress = 'waiting' | 'on-the-way' | 'reached' | 'ended';

export interface EarnedReward {
  readonly kind: 'RATE' | 'AMOUNT';
  readonly rateBps: number | null;
  readonly capMinor: string | null;
  readonly usedMinor: string;
  readonly currency: string;
  readonly startsAt: string;
  readonly endsAt: string;
}

export interface BroughtShop {
  readonly number: number;
  readonly progress: ReferralProgress;
  readonly joinedAt: string | null;
  readonly goalEndsAt: string | null;
  readonly rewarded: boolean;
  /** null: they cannot be read now. */
  readonly rewards: readonly EarnedReward[] | null;
}

export interface OwnReferrals {
  /** null while the program takes no new shops. */
  readonly terms: ReferralTerms | null;
  readonly code: string | null;
  /** The newest 100. */
  readonly referrals: readonly BroughtShop[];
  readonly total: number;
}

export interface OwnMembership {
  readonly progress: ReferralProgress;
  readonly joinedAt: string;
  readonly goalEndsAt: string | null;
  /** Never above the goal. */
  readonly countedMinor: string;
  readonly countedAt: string | null;
  readonly rewards: readonly EarnedReward[] | null;
  readonly terms: ReferralTerms;
}

/**
 * The sign-up address with the code after `#`: a browser never sends that part, so the code is in no
 * server log and no referrer header. The sign-up form reads it there.
 */
export function referralUrl(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, '')}/sign-up#invite=${encodeURIComponent(code)}`;
}

/** The code in groups of four, easier to read out; the API takes it with or without the hyphens. */
export const spacedCode = (code: string): string => code.replace(/(.{4})(?=.)/g, '$1-');
