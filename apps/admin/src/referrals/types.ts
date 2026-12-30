// What the panel reads of the buyer referral routes (apps/api promotions, marketing plan PR 3.3): the
// published reward with its versions, the cost check, and the list of referrals with those that wait
// for a person. Amounts are digit strings of minor units; instants are ISO strings.

export const REFERRAL_VIEW = 'promotions.referral.view';
/** Releases or refuses a referral that waits for a person (protected). */
export const REFERRAL_DECIDE = 'promotions.referral.decide';
/** Publishes the reward, with a fresh two-step code (protected). */
export const REFERRAL_PUBLISH = 'promotions.referral-program.publish';

export const BUYER_REFERRAL_HREF = '/buyer-referral';
/** The tabs of the page; `?tab=` names one. */
export const REFERRAL_TABS = ['rewards', 'referrals', 'review'] as const;
export type ReferralTab = (typeof REFERRAL_TABS)[number];
export const PROGRAM_PATH = 'promotions/admin/referral-program';
/** The list route; its counts, its file and the decisions are below it. */
export const REFERRALS_PATH = 'promotions/admin/referrals';
export const REFERRALS_SAVED_KEY = 'admin.promotions.referrals';

export const SIDES = ['referrer', 'referee'] as const;
export type Side = (typeof SIDES)[number];

export interface RewardTerms {
  readonly creditMinor: string | null;
  readonly coupon: {
    readonly promotionId: string;
    readonly amountMinor: string;
    /** Null: as long as its promotion. */
    readonly days: number | null;
  } | null;
  /** Points of the points program. */
  readonly points: number | null;
}

/** What one published version says, and what the form sends. */
export interface TermsDraft {
  readonly enabled: boolean;
  readonly testMode: boolean;
  readonly minFirstOrderMinor: string;
  readonly qualifyWithinDays: number;
  readonly maxRewardedPerReferrer: number;
  readonly monthlyBudgetMinor: string;
  readonly referrer: RewardTerms;
  readonly referee: RewardTerms;
}
export interface Terms extends TermsDraft {
  readonly id: string;
  readonly version: number;
  readonly currency: string;
  readonly publishedAt: string;
}
export interface TermsVersion extends Terms {
  readonly publishedByName: string | null;
}
export interface TermsVersions {
  readonly items: readonly TermsVersion[];
  readonly next: number | null;
}

export interface Program {
  /** Null while nothing was ever published. */
  readonly current: Terms | null;
  readonly currency: string;
  readonly timeZone: string;
  readonly limits: {
    readonly maxRewardMinor: string;
    readonly maxRewardedPerReferrer: number;
    readonly qualifyWithinDays: number;
  };
  /** The tax ruling is open: the reward runs in test mode only. */
  readonly testModeOnly: boolean;
  readonly usedInMonthMinor: string;
}

export type CostKind =
  | 'REFERRER_CREDIT'
  | 'REFERRER_COUPON'
  | 'REFERRER_POINTS'
  | 'REFEREE_CREDIT'
  | 'REFEREE_COUPON'
  | 'REFEREE_POINTS'
  | 'FIRST_ORDER_DISCOUNT';
export interface CostCheck {
  readonly fields: readonly { readonly path: string; readonly code: string }[];
  readonly taxRulingPending: boolean;
  /** Null while the terms are not valid. */
  readonly cost: {
    readonly lines: readonly { readonly kind: CostKind; readonly amountMinor: string }[];
    readonly totalMinor: string;
    readonly friendsAMonth: number;
    readonly payback: {
      readonly orderMinor: string;
      readonly keptMinor: string;
      readonly orders: number;
    } | null;
  } | null;
  readonly usedInMonthMinor: string;
  readonly couponEndsSoon: readonly Side[];
}

export const REFERRAL_STATUSES = [
  'PENDING',
  'WAITING',
  'HELD',
  'QUALIFIED',
  'REJECTED',
  'EXPIRED',
] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

export const HOLD_REASONS = [
  'SAME_ADDRESS',
  'SAME_PHONE',
  'ADDRESS_UNKNOWN',
  'PHONE_UNKNOWN',
  'CARD_UNKNOWN',
  'BUDGET_USED',
  'REWARD_UNAVAILABLE',
  'FRIENDS_SAME_ADDRESS',
  'FRIENDS_SAME_PHONE',
  'FRIENDS_SAME_CARD',
  'FRIENDS_NOT_COMPARED',
  'REOPENED',
] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];
export type Finding =
  | HoldReason
  | 'SAME_CARD'
  | 'OTHER_SOURCE'
  | 'ORDER_RETURNED'
  | 'ORDER_ON_HOLD'
  | 'ORDER_DISPUTED'
  | 'CAP_REACHED'
  | 'NOT_PAYABLE';
/** What a person weighs; every other finding stops a release, whoever wants it. */
const DOUBTS: readonly Finding[] = [
  'SAME_ADDRESS',
  'SAME_PHONE',
  'ADDRESS_UNKNOWN',
  'PHONE_UNKNOWN',
  'CARD_UNKNOWN',
  'FRIENDS_SAME_ADDRESS',
  'FRIENDS_SAME_PHONE',
  'FRIENDS_SAME_CARD',
  'FRIENDS_NOT_COMPARED',
  'REOPENED',
];
/** One card for both is a doubt, not a block, once a refused referral was opened again. */
export const isBlock = (finding: Finding, reopened: boolean): boolean =>
  !DOUBTS.includes(finding) && !(reopened && finding === 'SAME_CARD');
/** Blocks that somebody can take away: more budget, another promotion, a released payout. */
const FIXABLE: readonly Finding[] = [
  'BUDGET_USED',
  'REWARD_UNAVAILABLE',
  'ORDER_ON_HOLD',
  'NOT_PAYABLE',
];
export const isFixable = (finding: Finding): boolean => FIXABLE.includes(finding);
/** What the last look found; before the first one, why the referral was held. */
export const findingsOf = ({
  lastCheck,
  holdReasons,
}: Pick<ReferralRow, 'lastCheck' | 'holdReasons'>): readonly Finding[] =>
  lastCheck === null ? holdReasons : lastCheck.findings;

/** Why a held referral may be refused by a person. */
export const REFUSAL_REASONS = [
  'SAME_HOUSEHOLD',
  'SAME_PAYMENT',
  'NOT_GENUINE',
  'ORDER_RETURNED',
  'OTHER_SOURCE',
  'CAP_REACHED',
] as const;
export type RefusalReason = (typeof REFUSAL_REASONS)[number];
export const REJECT_REASONS = [...REFUSAL_REASONS, 'BUDGET_EXHAUSTED'] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

/** Why an admin opens a refused referral again. */
export const REOPEN_REASONS = ['SHARED_CARD', 'WRONG_DECISION', 'NEW_FACTS'] as const;
export type ReopenReason = (typeof REOPEN_REASONS)[number];

export interface ReferralRow {
  readonly id: string;
  readonly status: ReferralStatus;
  readonly joinedAt: string;
  readonly expiresAt: string;
  /** Null for an admin who may not see customers. */
  readonly people: {
    readonly referrerAccountId: string;
    readonly refereeAccountId: string;
  } | null;
  readonly orderId: string | null;
  readonly heldAt: string | null;
  /** When a WAITING one, whose order can still be returned, is decided; null for every other. */
  readonly dueAt: string | null;
  readonly holdReasons: readonly HoldReason[];
  /** An admin released it and the worker is on it. */
  readonly releaseRequestedAt: string | null;
  readonly lastCheck: { readonly at: string; readonly findings: readonly Finding[] } | null;
  readonly rejectReason: RejectReason | null;
  readonly decidedAt: string | null;
  readonly decidedByPerson: boolean;
  /** An admin opened it again after it was refused, which can happen once. */
  readonly reopened: {
    readonly at: string;
    readonly from: RejectReason;
    readonly reason: ReopenReason;
    readonly ticketRef: string;
  } | null;
  readonly costMinor: string | null;
  /** Null: made before the reward had versions. */
  readonly terms: {
    readonly version: number;
    readonly testMode: boolean;
    readonly minFirstOrderMinor: string;
    readonly referrer: RewardTerms;
    readonly referee: RewardTerms;
  } | null;
}
/** How many referrals each tab holds. */
export type ReferralCounts = Readonly<Record<string, number>>;
export interface ReferralPage {
  readonly items: readonly ReferralRow[];
}

/** After this long a release that got no answer may be asked again (as the API has it). */
const RELEASE_RETRY_MS = 60 * 60 * 1000;
export const isBeingPaid = (row: ReferralRow, now: number): boolean =>
  row.releaseRequestedAt !== null && now - Date.parse(row.releaseRequestedAt) < RELEASE_RETRY_MS;
