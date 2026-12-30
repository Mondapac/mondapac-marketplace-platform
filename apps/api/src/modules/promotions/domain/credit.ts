import type { Id, Temporal } from '@mondapac/shared-kernel';

// Wallet credit from promotions (phase 3): the refer-a-friend program and cashback. Credit is a
// payment instrument, not a discount, so none of this is in the calculation. These are the pure
// rules: what is owed, whether it is real or only recorded, and the stored shapes. Pure: the
// Market's numbers and the clock come in as arguments.

export const CREDIT_KINDS = ['CASHBACK', 'REFERRER_REWARD', 'REFEREE_REWARD'] as const;
export type CreditKind = (typeof CREDIT_KINDS)[number];

/** PENDING: reserved, the wallet not yet confirmed. RECORDED: the intended credit of a test-mode promotion. */
export const CREDIT_STATUSES = ['PENDING', 'GRANTED', 'RECORDED', 'FAILED'] as const;
export type CreditStatus = (typeof CREDIT_STATUSES)[number];

export const CREDIT_SOURCE_KINDS = ['SELLER_ORDER', 'REFERRAL'] as const;
export type CreditSourceKind = (typeof CREDIT_SOURCE_KINDS)[number];

/**
 * PENDING: no order yet. WAITING: its order was delivered and can still be returned. HELD: a person
 * decides.
 */
export const REFERRAL_STATUSES = [
  'PENDING',
  'WAITING',
  'HELD',
  'QUALIFIED',
  'REJECTED',
  'EXPIRED',
] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

export const REFERRAL_REJECT_REASONS = [
  'SAME_HOUSEHOLD',
  'SAME_PAYMENT',
  'CAP_REACHED',
  'BUDGET_EXHAUSTED',
  // Someone else brought the buyer: the account has one source (ADR-0065).
  'OTHER_SOURCE',
  // Only a person says these (marketing plan PR 3.3).
  'NOT_GENUINE',
  'ORDER_RETURNED',
] as const;
export type ReferralRejectReason = (typeof REFERRAL_REJECT_REASONS)[number];

/** Why a person may refuse a held referral. */
export const REFERRAL_REFUSAL_REASONS = [
  'SAME_HOUSEHOLD',
  'SAME_PAYMENT',
  'NOT_GENUINE',
  'ORDER_RETURNED',
  // What a look at a held referral can find as well (`ReferralFinding`).
  'OTHER_SOURCE',
  'CAP_REACHED',
] as const satisfies readonly ReferralRejectReason[];
export type ReferralRefusalReason = (typeof REFERRAL_REFUSAL_REASONS)[number];

/**
 * Why a referral waits for a person: what is shared, what could not be compared, and a promised
 * reward that cannot be paid now (the month's budget is used, or a coupon cannot be given).
 */
export const REFERRAL_HOLD_REASONS = [
  'SAME_ADDRESS',
  'SAME_PHONE',
  'ADDRESS_UNKNOWN',
  'PHONE_UNKNOWN',
  'CARD_UNKNOWN',
  'BUDGET_USED',
  'REWARD_UNAVAILABLE',
  // Shared with another friend of the same referrer.
  'FRIENDS_SAME_ADDRESS',
  'FRIENDS_SAME_PHONE',
  'FRIENDS_SAME_CARD',
  'FRIENDS_NOT_COMPARED',
  // It was refused, and an admin opened it again (`ReferralReopening`).
  'REOPENED',
] as const;
export type ReferralHoldReason = (typeof REFERRAL_HOLD_REASONS)[number];

/** What the last look at a held referral found: doubts a person weighs, and blocks. */
export const REFERRAL_FINDINGS = [
  ...REFERRAL_HOLD_REASONS,
  'SAME_CARD',
  'OTHER_SOURCE',
  /** The goods kept are below the first order the terms ask for. */
  'ORDER_RETURNED',
  'ORDER_ON_HOLD',
  'ORDER_DISPUTED',
  'CAP_REACHED',
  /** The Market does not pay this program now (its tax ruling, its limits, a test program). */
  'NOT_PAYABLE',
] as const;
export type ReferralFinding = (typeof REFERRAL_FINDINGS)[number];

/** The findings a person weighs; every other one stops a release, whoever wants it. */
const DOUBTS: readonly ReferralFinding[] = [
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
/**
 * One card for both stops every release, but not of a referral that was opened again: a family can
 * share a card, and then a person has the last word.
 */
export const isReferralBlock = (finding: ReferralFinding, reopened: boolean): boolean =>
  !DOUBTS.includes(finding) && !(reopened && finding === 'SAME_CARD');

/** Why an admin opens a refused referral again. */
export const REFERRAL_REOPEN_REASONS = ['SHARED_CARD', 'WRONG_DECISION', 'NEW_FACTS'] as const;
export type ReferralReopenReason = (typeof REFERRAL_REOPEN_REASONS)[number];

const TICKET_REF = /^[A-Za-z0-9][A-Za-z0-9._#/-]{0,63}$/;
/** As long as a card number or a bank account with its branch. */
const LONG_NUMBER = /([0-9][._#/-]*){12}/;
/** The support ticket in which the buyer asked, as wallet takes it: a reference, never a name. */
export const isTicketRef = (value: unknown): value is string =>
  typeof value === 'string' && TICKET_REF.test(value) && !LONG_NUMBER.test(value);

/** What the system found when it refused a referral itself, in the words of a look. */
const FOUND: Readonly<Partial<Record<ReferralRejectReason, ReferralFinding>>> = {
  SAME_PAYMENT: 'SAME_CARD',
  CAP_REACHED: 'CAP_REACHED',
  BUDGET_EXHAUSTED: 'BUDGET_USED',
  OTHER_SOURCE: 'OTHER_SOURCE',
  ORDER_RETURNED: 'ORDER_RETURNED',
};
/**
 * The last look a referral starts with when it is opened again: the one it had, else what the system
 * refused it for, so that the admin sees it and a proven shared card is not forgotten.
 */
export const lastCheckOfRefused = (
  refused: Pick<ReferralRecord, 'lastCheck' | 'rejectReason' | 'decidedAt' | 'decidedBy'>,
): ReferralRecord['lastCheck'] => {
  if (refused.lastCheck !== null) return refused.lastCheck;
  const found = refused.rejectReason === null ? undefined : FOUND[refused.rejectReason];
  return found === undefined || refused.decidedAt === null || refused.decidedBy !== null
    ? null
    : { at: refused.decidedAt, findings: [found] };
};

/** One credit the platform owes or has paid. */
/**
 * What one succeeded refund takes back of a GRANTED cashback (customers phase 4c-2): its share of
 * what is to be taken back in all, then, once DONE, what the wallet actually took. Or what an admin
 * took back of a GRANTED credit of any kind after misuse; the wallet took it before the row was made.
 */
export interface ClawbackRecord {
  readonly id: Id<'CreditClawback'>;
  readonly creditId: Id<'PromotionCredit'>;
  /** Exactly one of the two. */
  readonly refundId: Id<'Refund'> | null;
  readonly takeBackId: Id<'WalletCreditSettlement'> | null;
  /** 1, 2, … per credit: a running count that makes two refunds of one credit clash. */
  readonly seq: number;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly status: 'PENDING' | 'DONE';
  readonly clawedMinor: bigint | null;
  readonly walletJournalId: string | null;
  readonly createdAt: Temporal.Instant;
  readonly settledAt: Temporal.Instant | null;
}

export interface CreditRecord {
  readonly id: Id<'PromotionCredit'>;
  readonly promotionId: Id<'Promotion'>;
  readonly kind: CreditKind;
  readonly recipientAccountId: Id<'Account'>;
  /** The order that earned it. */
  readonly orderId: Id<'Order'> | null;
  readonly sourceKind: CreditSourceKind;
  readonly sourceId: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly status: CreditStatus;
  readonly failureCode: string | null;
  readonly walletJournalId: string | null;
  readonly idempotencyKey: string;
  readonly createdAt: Temporal.Instant;
  readonly settledAt: Temporal.Instant | null;
  /**
   * A PENDING cashback waits until this instant: the seller order's payout release (customers
   * phase 4c), so a refund or a dispute inside the hold still lowers or cancels it. Null once its
   * amount is final (the wallet may then be called) and for every other credit.
   */
  readonly grantAfter: Temporal.Instant | null;
  /**
   * What a cashback was earned on (Hassan H-2): the amount reserved at delivery and the goods
   * (minor units) it was earned on. A refund lowers the credit pro rata from these, never from
   * the promotion's rate as it is now. Null for every other credit (and a cashback made before).
   */
  readonly earnedOn: { readonly reservedMinor: bigint; readonly goodsMinor: bigint } | null;
}

/**
 * What a cashback earned on `basis` keeps when only `goodsKept` of those goods remain: pro rata,
 * rounded up (a part of a cent stays with the customer), never more than the reserved amount.
 */
export function keptPart(
  basis: { readonly reservedMinor: bigint; readonly goodsMinor: bigint },
  goodsKept: bigint,
): bigint {
  if (goodsKept <= 0n) return 0n;
  if (goodsKept >= basis.goodsMinor) return basis.reservedMinor;
  const product = basis.reservedMinor * goodsKept;
  const kept = product / basis.goodsMinor + (product % basis.goodsMinor === 0n ? 0n : 1n);
  return kept < basis.reservedMinor ? kept : basis.reservedMinor;
}

/** An admin opened a refused referral again, which can happen once. */
export interface ReferralReopening {
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'>;
  /** What it was refused for. */
  readonly from: ReferralRejectReason;
  readonly reason: ReferralReopenReason;
  readonly ticketRef: string;
}

export interface ReferralRecord {
  readonly id: Id<'Referral'>;
  readonly promotionId: Id<'Promotion'>;
  /** The published terms it was made under; null for one older than the versions. */
  readonly termsId: Id<'ReferralTerms'> | null;
  readonly referrerAccountId: Id<'Account'>;
  readonly refereeAccountId: Id<'Account'>;
  readonly status: ReferralStatus;
  readonly rejectReason: ReferralRejectReason | null;
  /** Set together when the referral was held for a person, and kept after the decision. */
  readonly holdReasons: readonly ReferralHoldReason[] | null;
  readonly heldAt: Temporal.Instant | null;
  readonly createdAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
  readonly decidedAt: Temporal.Instant | null;
  /** The admin who decided a held one; null for what the system decided. */
  readonly decidedBy: Id<'Account'> | null;
  /** What its rewards can cost, once rewarded under published terms. */
  readonly costMinor: bigint | null;
  /** An admin wants a held one released: the worker looks at it again, then pays or clears this. */
  readonly releaseRequest: { readonly at: Temporal.Instant; readonly by: Id<'Account'> } | null;
  /** The last look at a held one; no findings: nothing speaks against it. */
  readonly lastCheck: {
    readonly at: Temporal.Instant;
    readonly findings: readonly ReferralFinding[];
  } | null;
  /** When a WAITING one is looked at again; null for every other. */
  readonly dueAt: Temporal.Instant | null;
  readonly reopened: ReferralReopening | null;
  readonly qualifyingOrderId: Id<'Order'> | null;
  readonly qualifyingSellerOrderId: Id<'SellerOrder'> | null;
}

/**
 * What a credit becomes for one promotion and one order:
 * - `REAL`: the wallet is credited.
 * - `RECORD`: only the intended credit is kept (a test-mode promotion, which never moves money).
 * - `SKIP`: nothing happens (platform money while the Market's tax ruling is not confirmed, or a
 *   test order, which never earns real credit).
 */
export type CreditMode = 'REAL' | 'RECORD' | 'SKIP';

export function creditModeFor(facts: {
  readonly promotionTestMode: boolean;
  readonly orderIsTest: boolean;
  /** Whether the one who pays may: the platform needs the tax adviser's answer. */
  readonly taxAllows: boolean;
}): CreditMode {
  if (facts.promotionTestMode) return 'RECORD';
  if (!facts.taxAllows) return 'SKIP';
  if (facts.orderIsTest) return 'SKIP';
  return 'REAL';
}

/** floor(amount x bps / 10000), never negative. */
export const shareOf = (amount: bigint, bps: number): bigint =>
  amount <= 0n ? 0n : (amount * BigInt(bps)) / 10000n;

/**
 * The cashback of one delivered order: the promotion's percent of the goods the customer paid
 * (floored), within what is left of the per-order cap (the order may have been credited already,
 * seller order by seller order) and of the promotion's budget. Zero when the goods are below the
 * minimum spend or any limit is used up.
 */
export function cashbackAmount(args: {
  readonly goodsPaid: bigint;
  readonly bps: number;
  readonly capMinor: bigint;
  readonly alreadyCreditedForOrder: bigint;
  readonly minSpendMinor: bigint | null;
  readonly budgetLeft: bigint | null;
}): bigint {
  if (args.minSpendMinor !== null && args.goodsPaid < args.minSpendMinor) return 0n;
  let amount = shareOf(args.goodsPaid, args.bps);
  const capLeft = args.capMinor - args.alreadyCreditedForOrder;
  if (amount > capLeft) amount = capLeft;
  if (args.budgetLeft !== null && amount > args.budgetLeft) amount = args.budgetLeft;
  return amount > 0n ? amount : 0n;
}

/** Whole days from `earlier` to `later` (floored; negative when `earlier` is in the future). */
export function wholeDaysBetween(earlier: Temporal.Instant, later: Temporal.Instant): number {
  const hours = later.since(earlier, { largestUnit: 'hour' }).hours;
  return Math.floor(hours / 24);
}

/** The idempotency key of a credit: stable per kind and source, within the wallet's key alphabet. */
export const creditKey = (kind: CreditKind, sourceId: string): string =>
  `promotions:${kind.toLowerCase().replaceAll('_', '-')}:${sourceId}`;

/**
 * What a comparison of two accounts may say; nothing else leaves the module that owns the data.
 * `unknown`: too little to tell. `unread`: the comparison did not happen (an outage, no time).
 */
export type Match = 'same' | 'different' | 'unknown' | 'unread';

/** The new customer's qualifying order against the referrer's own paid orders. */
export interface ReferralMatches {
  readonly address: Match;
  readonly phone: Match;
  readonly card: Match;
}

/**
 * What the abuse check of a referral found (R16): one card for both accounts is refused; anything
 * else that is shared, or could not be compared, is a reason for a person to look. The doubts are
 * there beside a shared card too, because a person may weigh that card once a refused referral was
 * opened again, and then has to see all of them. No card and no doubt: clear.
 */
export interface ReferralCheck {
  readonly sameCard: boolean;
  readonly doubts: readonly ReferralHoldReason[];
}
export function checkReferral(matches: ReferralMatches): ReferralCheck {
  const isOpen = (match: Match) => match === 'unknown' || match === 'unread';
  const reasons: ReferralHoldReason[] = [];
  if (matches.address === 'same') reasons.push('SAME_ADDRESS');
  if (matches.phone === 'same') reasons.push('SAME_PHONE');
  if (isOpen(matches.address)) reasons.push('ADDRESS_UNKNOWN');
  if (isOpen(matches.phone)) reasons.push('PHONE_UNKNOWN');
  if (isOpen(matches.card)) reasons.push('CARD_UNKNOWN');
  return { sameCard: matches.card === 'same', doubts: reasons };
}

/**
 * What a new customer shares with the referrer's other friends: one person with several accounts, or
 * a family, so a person looks. Too little to tell is no doubt, because most friends have few orders;
 * a comparison that did not happen, or friends left out of it, is one.
 */
export const sharedWithFriends = (
  matches: readonly ReferralMatches[],
  areAllCompared: boolean,
): readonly ReferralHoldReason[] => {
  const isShared = (field: keyof ReferralMatches) => matches.some((one) => one[field] === 'same');
  const isUnread = matches.some((one) => Object.values(one).includes('unread'));
  return [
    ...(isShared('address') ? (['FRIENDS_SAME_ADDRESS'] as const) : []),
    ...(isShared('phone') ? (['FRIENDS_SAME_PHONE'] as const) : []),
    ...(isShared('card') ? (['FRIENDS_SAME_CARD'] as const) : []),
    ...(isUnread || !areAllCompared ? (['FRIENDS_NOT_COMPARED'] as const) : []),
  ];
};
