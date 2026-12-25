import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { TERMS_CHANGE_REASONS } from './payout-terms';
import { HOLD_REASONS, RELEASE_REASONS } from './payout-hold';
import type { RewardCloseReason, RewardSourcePart } from './commission-reward';
import { DECISION_BEARERS, DECISION_REASON_CODES } from './dispute';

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

/** The audit target type of a payout. */
export const PAYOUT_TARGET = 'commission-payouts.payout';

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
    transfer: auditField.money(),
    approvalReason: auditField.enumOf(['first-payout', 'terms'] as const),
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

/** A seller was given a commission reward (marketing plan PR 3.6). `capMinor` null: no limit. */
export const CommissionRewardGranted = defineAuditAction({
  action: 'commission-payouts.commission-reward.grant',
  targetType: COMMISSION_REWARD_TARGET,
  actors: ['system'],
  after: {
    sellerId: auditField.id(),
    sourceId: auditField.id(),
    part: auditField.enumOf(['referrer-rate', 'referrer-amount', 'shop-rate', 'shop-amount']),
    rateBps: auditField.optional(auditField.integer()),
    capMinor: auditField.optional(auditField.integer()),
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

export const COMMISSION_PAYOUTS_AUDIT_ACTIONS = [
  CommissionRateSet,
  CommissionRateCleared,
  PayoutTermsSet,
  PayoutTermsCleared,
  CommissionRateReverted,
  PayoutTermsReverted,
  PayoutHoldPlaced,
  PayoutHoldReleased,
  DisputeDecided,
  PayoutApproved,
  CommissionRewardGranted,
  CommissionRewardsClosed,
] as const;
