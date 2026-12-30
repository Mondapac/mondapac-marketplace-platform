import { CLOSE_REASONS, MONEY_CHECKS, MONEY_DIFFERENCE_KINDS } from './money-check';
import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { MARKET_COMMISSION_SETTINGS } from './market-commission-change';
import { SELLER_SETTINGS } from './seller-setting';
import { TERMS_CHANGE_REASONS } from './payout-terms';
import { HOLD_REASONS, RELEASE_REASONS } from './payout-hold';
import type { RewardCloseReason, RewardSourcePart } from './commission-reward';
import { ABOVE_LIMIT_REASONS, APPROVAL_REASONS } from './payout';
import { DECISION_BEARERS, DECISION_REASON_CODES } from './dispute';
import { DISPUTE_NOTE_KINDS } from './dispute-case-work';

// The audited actions of commission-payouts (Phase 5 package 5), registered at boot with
// `registerAuditActions('commission-payouts', COMMISSION_PAYOUTS_AUDIT_ACTIONS)`. Ids and whole
// numbers only; a rate is in basis points.

/** The audit target type of a seller's commission rate. */
export const SELLER_COMMISSION_RATE_TARGET = 'commission-payouts.seller-commission-rate';

/**
 * An admin set a seller's own commission rate. `rateBps` before is null when the seller was on
 * the Market rate; `belowMarketRate` flags a rate under the Market's (a review signal).
 */
export const CommissionRateSet = defineAuditAction({
  action: 'commission-payouts.commission-rate.set',
  targetType: SELLER_COMMISSION_RATE_TARGET,
  actors: ['authenticated'],
  before: { rateBps: auditField.optional(auditField.integer()) },
  after: {
    rateBps: auditField.integer(),
    marketRateBps: auditField.integer(),
    belowMarketRate: auditField.boolean(),
  },
});

/** An admin removed a seller's own rate: the seller is back on the Market rate. */
export const CommissionRateCleared = defineAuditAction({
  action: 'commission-payouts.commission-rate.clear',
  targetType: SELLER_COMMISSION_RATE_TARGET,
  actors: ['authenticated'],
  before: { rateBps: auditField.integer() },
  after: { marketRateBps: auditField.integer() },
});

/** The audit target type of a seller's payout terms override. */
export const SELLER_PAYOUT_TERMS_TARGET = 'commission-payouts.seller-payout-terms';

/**
 * The override fields as audited: whole numbers and codes only. `weekdaysMask` is the ISO weekday
 * bitmask (bit 0 = Monday) and `localMinute` the minute of the local day; null = the Market's value.
 * `before` carries the same fields with `version` null when the seller had no override. The approval
 * mode is audited in lower case (`auto`, `manual`), as an audit code must be.
 */
const termsFields = {
  weekdaysMask: auditField.optional(auditField.integer()),
  localMinute: auditField.optional(auditField.integer()),
  holdDaysCarrier: auditField.optional(auditField.integer()),
  holdDaysSellerClick: auditField.optional(auditField.integer()),
  minimumMinor: auditField.optional(auditField.integer()),
  approvalMode: auditField.optional(auditField.enumOf(['auto', 'manual'] as const)),
  version: auditField.optional(auditField.integer()),
};

/** An admin set a seller's payout terms override (created it, or replaced it). */
export const PayoutTermsSet = defineAuditAction({
  action: 'commission-payouts.payout-terms.set',
  targetType: SELLER_PAYOUT_TERMS_TARGET,
  actors: ['authenticated'],
  before: termsFields,
  after: { ...termsFields, reasonCode: auditField.enumOf(TERMS_CHANGE_REASONS) },
});

/** An admin removed a seller's override: the seller is back on the Market's terms. */
export const PayoutTermsCleared = defineAuditAction({
  action: 'commission-payouts.payout-terms.clear',
  targetType: SELLER_PAYOUT_TERMS_TARGET,
  actors: ['authenticated'],
  before: termsFields,
  after: {
    version: auditField.optional(auditField.integer()),
    reasonCode: auditField.enumOf(TERMS_CHANGE_REASONS),
  },
});

/**
 * A reviewer rejected, or its author withdrew, a rate change in Admin Inbox › System requests, and
 * the rate before came back (null = the seller is on the Market rate again). `requestId` names the
 * System request, so a revert is never mistaken for an admin's own edit.
 */
export const CommissionRateReverted = defineAuditAction({
  action: 'commission-payouts.commission-rate.reverted',
  targetType: SELLER_COMMISSION_RATE_TARGET,
  actors: ['authenticated'],
  before: { rateBps: auditField.optional(auditField.integer()) },
  after: {
    rateBps: auditField.optional(auditField.integer()),
    marketRateBps: auditField.integer(),
    requestId: auditField.id(),
  },
});

/**
 * A reviewer rejected, or its author withdrew, a payout terms change in Admin Inbox › System
 * requests, and the override before came back (`version` null = removed). `requestId` names the
 * System request.
 */
export const PayoutTermsReverted = defineAuditAction({
  action: 'commission-payouts.payout-terms.reverted',
  targetType: SELLER_PAYOUT_TERMS_TARGET,
  actors: ['authenticated'],
  before: termsFields,
  after: { ...termsFields, requestId: auditField.id() },
});

/** The audit target type of a payout hold. */
export const PAYOUT_HOLD_TARGET = 'commission-payouts.payout-hold';

/** A hold was placed: by an admin (reason `admin-review` or `bank-change`) or by the system. */
export const PayoutHoldPlaced = defineAuditAction({
  action: 'commission-payouts.payout-hold.place',
  targetType: PAYOUT_HOLD_TARGET,
  actors: ['authenticated', 'system'],
  after: {
    sellerId: auditField.id(),
    sellerOrderId: auditField.optional(auditField.id()),
    reason: auditField.enumOf(HOLD_REASONS),
    sourceRef: auditField.id(),
  },
});

/**
 * A hold was released: by an admin (any reason, `seller-suspended` included) with a reason code, or
 * by the system when a dispute closes (package 8b: won, a closed inquiry, or every seller order
 * decided).
 */
export const PayoutHoldReleased = defineAuditAction({
  action: 'commission-payouts.payout-hold.release',
  targetType: PAYOUT_HOLD_TARGET,
  actors: ['authenticated', 'system'],
  before: {
    sellerId: auditField.id(),
    sellerOrderId: auditField.optional(auditField.id()),
    reason: auditField.enumOf(HOLD_REASONS),
  },
  after: { releaseReason: auditField.enumOf(RELEASE_REASONS) },
});

/** An admin took the Held money list out as a file; counts only, never the filter. */
export const HeldMoneyExported = defineAuditAction({
  action: 'commission-payouts.held-money.exported',
  targetType: 'commission-payouts.held-money',
  targetId: auditField.enumOf(['held-money']),
  actors: ['authenticated'],
  after: {
    format: auditField.enumOf(['csv', 'xlsx']),
    rowCount: auditField.integer(),
    selection: auditField.enumOf(['rows', 'filter']),
  },
});

/** The audit target type of an admin's decision on a lost chargeback. */
export const DISPUTE_DECISION_TARGET = 'commission-payouts.dispute-decision';

/**
 * An admin decided who bears a lost chargeback on one seller order (package 8b): the platform
 * (no ledger row) or the seller up to its unreversed share (a `dispute-debit`), or, in needs-review
 * only, reversed a seller decision (a `dispute-reinstate`). `before` is the state the admin saw:
 * the bearer already decided (absent when none) and the cap on offer (absent when it is zero); `after` is the decision.
 */
export const DisputeDecided = defineAuditAction({
  action: 'commission-payouts.dispute.decide',
  targetType: DISPUTE_DECISION_TARGET,
  actors: ['authenticated'],
  before: {
    bearer: auditField.optional(auditField.enumOf(DECISION_BEARERS)),
    capAmount: auditField.optional(auditField.money()),
  },
  after: {
    disputeId: auditField.id(),
    sellerOrderId: auditField.id(),
    sellerId: auditField.id(),
    bearer: auditField.enumOf(DECISION_BEARERS),
    amount: auditField.optional(auditField.money()),
    reasonCode: auditField.enumOf(DECISION_REASON_CODES),
    reversal: auditField.boolean(),
  },
});

/** The audit target type of a difference a money check found. */
export const MONEY_DIFFERENCE_TARGET = 'commission-payouts.money-difference';

/** An admin closed a difference of a money check (accounting 1.4): the cause is known, no book moved. */
export const MoneyDifferenceClosed = defineAuditAction({
  action: 'commission-payouts.money-difference.close',
  targetType: MONEY_DIFFERENCE_TARGET,
  actors: ['authenticated'],
  after: {
    check: auditField.enumOf(MONEY_CHECKS),
    kind: auditField.enumOf(MONEY_DIFFERENCE_KINDS),
    sellerId: auditField.optional(auditField.id()),
    reason: auditField.enumOf(CLOSE_REASONS),
  },
});

/** The audit target type of a dispute case. */
export const DISPUTE_CASE_TARGET = 'commission-payouts.dispute-case';

/** An admin took over a dispute case, handed it to another admin or took the owner off (null). */
export const DisputeOwnerChanged = defineAuditAction({
  action: 'commission-payouts.dispute.owner-change',
  targetType: DISPUTE_CASE_TARGET,
  actors: ['authenticated'],
  before: { ownerAccountId: auditField.optional(auditField.id()) },
  after: { ownerAccountId: auditField.optional(auditField.id()) },
});

/** An admin wrote a note or recorded a seller's answer: which one and how long, never the text. */
export const DisputeNoteAdded = defineAuditAction({
  action: 'commission-payouts.dispute.note-add',
  targetType: DISPUTE_CASE_TARGET,
  actors: ['authenticated'],
  after: {
    noteId: auditField.id(),
    kind: auditField.enumOf(DISPUTE_NOTE_KINDS),
    sellerOrderId: auditField.optional(auditField.id()),
    length: auditField.integer(),
  },
});

/** An admin reminded a seller in the seller panel to help with a disputed seller order. */
export const DisputeSellerReminded = defineAuditAction({
  action: 'commission-payouts.dispute.seller-remind',
  targetType: DISPUTE_CASE_TARGET,
  actors: ['authenticated'],
  after: {
    reminderId: auditField.id(),
    sellerOrderId: auditField.id(),
    sellerId: auditField.id(),
  },
});

/**
 * An admin opened the evidence pack of a dispute: written before the pack is shown. `withBuyer` says
 * whether it held the buyer's name, email and address; never what they were.
 */
export const DisputeEvidenceOpened = defineAuditAction({
  action: 'commission-payouts.dispute.evidence-open',
  targetType: DISPUTE_CASE_TARGET,
  actors: ['authenticated'],
  after: { orderId: auditField.id(), withBuyer: auditField.boolean() },
});

/** The audit target type of a payout. */
export const PAYOUT_TARGET = 'commission-payouts.payout';

/** How many parts of a split one audit row lists (its size limit); `partCount` is always the number. */
export const MAX_AUDITED_PARTS = 24;

/**
 * An admin approved a payout that waited for it (package 6d), with the transfer amount they saw:
 * the approval binds that amount. Nothing is transferred in the admin's request; the worker
 * instructs the payout. `before` is the state the admin saw.
 */
export const PayoutApproved = defineAuditAction({
  action: 'commission-payouts.payout.approve',
  targetType: PAYOUT_TARGET,
  actors: ['authenticated'],
  before: { state: auditField.enumOf(['awaiting-approval'] as const) },
  after: {
    sellerId: auditField.id(),
    state: auditField.enumOf(['approved'] as const),
    /** What the admin approved: the transfer, or the total of all parts of a split. */
    transfer: auditField.money(),
    approvalReason: auditField.enumOf(APPROVAL_REASONS),
    /** When the two-step code of this approval was verified. */
    stepUpVerifiedAt: auditField.instant(),
    splitId: auditField.optional(auditField.id()),
    limit: auditField.optional(auditField.money()),
    aboveLimitReason: auditField.optional(auditField.enumOf(ABOVE_LIMIT_REASONS)),
    /** How many parts the approval covers, and of the first ones each payout. */
    partCount: auditField.optional(auditField.integer()),
    partIds: auditField.listOf(auditField.id(), MAX_AUDITED_PARTS),
    partAmounts: auditField.listOf(auditField.money(), MAX_AUDITED_PARTS),
  },
});

/** The part before was paid, so the next part of an approved split starts (accounting 0.4). */
export const PayoutPartReleased = defineAuditAction({
  action: 'commission-payouts.payout-part.released',
  targetType: PAYOUT_TARGET,
  actors: ['system'],
  after: {
    sellerId: auditField.id(),
    splitId: auditField.id(),
    partNo: auditField.integer(),
    afterPayoutId: auditField.id(),
  },
});

/** A part of a split ended without paying: the parts after it never start. */
export const PayoutSplitStopped = defineAuditAction({
  action: 'commission-payouts.payout-split.stopped',
  targetType: PAYOUT_TARGET,
  actors: ['system'],
  after: {
    sellerId: auditField.id(),
    splitId: auditField.id(),
    partNo: auditField.integer(),
    state: auditField.enumOf(['voided', 'not-sent', 'failed'] as const),
    partsVoided: auditField.integer(),
  },
});

/** The audit target types of the commission rewards: a reward, and what earned it. */
export const COMMISSION_REWARD_TARGET = 'commission-payouts.commission-reward';
export const REWARD_SOURCE_TARGET = 'commission-payouts.reward-source';

/** The codes the audit log writes for a reward's part and for why a source was closed. */
export const REWARD_PART_CODES = {
  REFERRER_RATE: 'referrer-rate',
  REFERRER_AMOUNT: 'referrer-amount',
  SHOP_RATE: 'shop-rate',
  SHOP_AMOUNT: 'shop-amount',
} as const satisfies Record<RewardSourcePart, string>;
export const REWARD_CLOSE_CODES = {
  SAME_BUSINESS: 'same-business',
  SAME_BANK_ACCOUNT: 'same-bank-account',
  SAME_OWNER: 'same-owner',
  FRAUD: 'fraud',
  OTHER_SOURCE: 'other-source',
  OTHER: 'other',
} as const satisfies Record<RewardCloseReason, string>;

/** A seller was given a commission reward (marketing plan PR 3.6). `cap` null: no limit. */
export const CommissionRewardGranted = defineAuditAction({
  action: 'commission-payouts.commission-reward.grant',
  targetType: COMMISSION_REWARD_TARGET,
  actors: ['system'],
  after: {
    sellerId: auditField.id(),
    sourceId: auditField.id(),
    part: auditField.enumOf(['referrer-rate', 'referrer-amount', 'shop-rate', 'shop-amount']),
    rateBps: auditField.optional(auditField.integer()),
    cap: auditField.optional(auditField.money()),
    startsAt: auditField.instant(),
    endsAt: auditField.instant(),
  },
});

/** What is left of a source's rewards was cancelled, and the source gives none again. */
export const CommissionRewardsClosed = defineAuditAction({
  action: 'commission-payouts.commission-rewards.close',
  targetType: REWARD_SOURCE_TARGET,
  actors: ['system'],
  after: {
    reason: auditField.enumOf([
      'same-business',
      'same-bank-account',
      'same-owner',
      'fraud',
      'other-source',
      'other',
    ]),
    cancelled: auditField.integer(),
  },
});

/** The audit target type of one dated version of a Market commission value (ADR-0077). */
export const MARKET_COMMISSION_VERSION_TARGET = 'commission-payouts.market-commission-version';

/** The numbers of a value as audited; all null: no lower commission. */
const commissionValue = {
  rateBps: auditField.optional(auditField.integer()),
  reductionBps: auditField.optional(auditField.integer()),
  floorBps: auditField.optional(auditField.integer()),
  months: auditField.optional(auditField.integer()),
  /** The one number of a payout setting (domain/payout-settings.ts). */
  number: auditField.optional(auditField.integer()),
  leadDays: auditField.optional(auditField.integer()),
};
/** An admin decided with a two-step code given for exactly this change; the reason stays in the row. */
const commissionDecision = {
  setting: auditField.enumOf(MARKET_COMMISSION_SETTINGS),
  reasonGiven: auditField.boolean(),
  stepUpSessionId: auditField.id(),
  stepUpVerifiedAt: auditField.instant(),
};

/** An admin scheduled a new value; `worseForSellers` says which notice it needed. */
export const MarketCommissionScheduled = defineAuditAction({
  action: 'commission-payouts.market-commission.schedule',
  targetType: MARKET_COMMISSION_VERSION_TARGET,
  actors: ['authenticated'],
  before: { ...commissionValue, supersedesId: auditField.id() },
  after: {
    ...commissionValue,
    ...commissionDecision,
    startsAt: auditField.instant(),
    noticeHours: auditField.integer(),
    worseForSellers: auditField.boolean(),
  },
});

/** An admin cancelled a scheduled value before its start. */
export const MarketCommissionCancelled = defineAuditAction({
  action: 'commission-payouts.market-commission.cancel',
  targetType: MARKET_COMMISSION_VERSION_TARGET,
  actors: ['authenticated'],
  before: { ...commissionValue, startsAt: auditField.instant() },
  after: commissionDecision,
});

/** A scheduled value came into force; written by a job shortly after its start. */
export const MarketCommissionStarted = defineAuditAction({
  action: 'commission-payouts.market-commission.start',
  targetType: MARKET_COMMISSION_VERSION_TARGET,
  actors: ['system'],
  after: {
    ...commissionValue,
    setting: auditField.enumOf(MARKET_COMMISSION_SETTINGS),
    startsAt: auditField.instant(),
  },
});

/** The audit target type of one dated version of a category's commission difference (ADR-0077). */
export const CATEGORY_DIFFERENCE_VERSION_TARGET = 'commission-payouts.category-difference-version';

/** The category's own difference, in basis points; none: it follows the category above it. */
const categoryDifference = {
  categoryId: auditField.id(),
  differenceBps: auditField.optional(auditField.integer()),
};
const categoryDecision = {
  reasonGiven: auditField.boolean(),
  stepUpSessionId: auditField.id(),
  stepUpVerifiedAt: auditField.instant(),
};

/** An admin scheduled a difference; `effect*`: what the category's products carry before and after. */
export const CategoryDifferenceScheduled = defineAuditAction({
  action: 'commission-payouts.category-difference.schedule',
  targetType: CATEGORY_DIFFERENCE_VERSION_TARGET,
  actors: ['authenticated'],
  before: {
    ...categoryDifference,
    effectBps: auditField.integer(),
    supersedesId: auditField.id(),
  },
  after: {
    ...categoryDifference,
    ...categoryDecision,
    effectBps: auditField.integer(),
    startsAt: auditField.instant(),
    noticeHours: auditField.integer(),
  },
});

/** An admin cancelled a scheduled difference before its start. */
export const CategoryDifferenceCancelled = defineAuditAction({
  action: 'commission-payouts.category-difference.cancel',
  targetType: CATEGORY_DIFFERENCE_VERSION_TARGET,
  actors: ['authenticated'],
  before: { ...categoryDifference, startsAt: auditField.instant() },
  after: categoryDecision,
});

/** A scheduled difference came into force; written by a job shortly after its start. */
export const CategoryDifferenceStarted = defineAuditAction({
  action: 'commission-payouts.category-difference.start',
  targetType: CATEGORY_DIFFERENCE_VERSION_TARGET,
  actors: ['system'],
  after: { ...categoryDifference, startsAt: auditField.instant() },
});

/** The audit target type of one dated version of a seller's own payout term or commission rate (ADR-0077). */
export const SELLER_SETTING_VERSION_TARGET = 'commission-payouts.seller-setting-version';

/** One seller's setting as audited; no number: the Market's value. */
const sellerSetting = {
  sellerId: auditField.id(),
  setting: auditField.enumOf(SELLER_SETTINGS),
  number: auditField.optional(auditField.integer()),
};
const sellerSettingDecision = {
  reasonGiven: auditField.boolean(),
  stepUpSessionId: auditField.id(),
  stepUpVerifiedAt: auditField.instant(),
};

/** An admin scheduled another value for one seller; `worseForSeller`: the seller is told ahead. */
export const SellerSettingScheduled = defineAuditAction({
  action: 'commission-payouts.seller-setting.schedule',
  targetType: SELLER_SETTING_VERSION_TARGET,
  actors: ['authenticated'],
  before: {
    number: auditField.optional(auditField.integer()),
    supersedesId: auditField.id(),
  },
  after: {
    ...sellerSetting,
    ...sellerSettingDecision,
    startsAt: auditField.instant(),
    noticeHours: auditField.integer(),
    worseForSeller: auditField.boolean(),
  },
});

/** An admin cancelled a seller's scheduled change before its start. */
export const SellerSettingCancelled = defineAuditAction({
  action: 'commission-payouts.seller-setting.cancel',
  targetType: SELLER_SETTING_VERSION_TARGET,
  actors: ['authenticated'],
  before: {
    number: auditField.optional(auditField.integer()),
    startsAt: auditField.instant(),
  },
  after: {
    sellerId: auditField.id(),
    setting: auditField.enumOf(SELLER_SETTINGS),
    ...sellerSettingDecision,
  },
});

/** A seller's scheduled change came into force; written by a job shortly after its start. */
export const SellerSettingStarted = defineAuditAction({
  action: 'commission-payouts.seller-setting.start',
  targetType: SELLER_SETTING_VERSION_TARGET,
  actors: ['system'],
  after: { ...sellerSetting, startsAt: auditField.instant() },
});

/**
 * A reviewer rejected, or its author withdrew, a seller's own value in Admin Inbox › System requests:
 * before its start it was cancelled (`cancelled`), after it the value before was scheduled again, with
 * the wait any change has. The target is the version that was cancelled or added.
 */
export const SellerSettingReverted = defineAuditAction({
  action: 'commission-payouts.seller-setting.reverted',
  targetType: SELLER_SETTING_VERSION_TARGET,
  actors: ['authenticated'],
  before: { number: auditField.optional(auditField.integer()) },
  after: {
    ...sellerSetting,
    cancelled: auditField.boolean(),
    startsAt: auditField.instant(),
    requestId: auditField.id(),
  },
});

export const COMMISSION_PAYOUTS_AUDIT_ACTIONS = [
  CommissionRateSet,
  CommissionRateCleared,
  PayoutTermsSet,
  PayoutTermsCleared,
  CommissionRateReverted,
  PayoutTermsReverted,
  PayoutHoldPlaced,
  PayoutHoldReleased,
  HeldMoneyExported,
  DisputeDecided,
  MoneyDifferenceClosed,
  DisputeOwnerChanged,
  DisputeNoteAdded,
  DisputeSellerReminded,
  DisputeEvidenceOpened,
  PayoutApproved,
  PayoutPartReleased,
  PayoutSplitStopped,
  CommissionRewardGranted,
  CommissionRewardsClosed,
  MarketCommissionScheduled,
  MarketCommissionCancelled,
  MarketCommissionStarted,
  CategoryDifferenceScheduled,
  CategoryDifferenceCancelled,
  CategoryDifferenceStarted,
  SellerSettingScheduled,
  SellerSettingCancelled,
  SellerSettingStarted,
  SellerSettingReverted,
] as const;
