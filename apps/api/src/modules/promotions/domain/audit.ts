import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { GIFT_DECLINE_REASONS, GIFT_LIMITS } from './gift-coupon';
import { APOLOGY_DECLINE_REASONS, APOLOGY_LIMITS, APOLOGY_REASONS } from './apology';
import { COUPON_SOURCES } from './coupon';
import { GOODS_TARGETS } from './goods-target';
import { PROMOTIONS_STATUSES } from './market-status';
import {
  REFERRAL_FINDINGS,
  REFERRAL_HOLD_REASONS,
  REFERRAL_REFUSAL_REASONS,
  REFERRAL_REJECT_REASONS,
  REFERRAL_REOPEN_REASONS,
} from './credit';
import { PACK_DATE_KINDS } from './pack-date';
import {
  CREATABLE_TYPES,
  FUNDINGS,
  PROMOTION_STATUSES,
  REWARD_KINDS,
  SEGMENT_KINDS,
} from './promotion';
import { PROMOTION_LIMIT_NAMES } from './promotion-limits';
import { REJECTION_REASONS } from './review-rejection';

// The audited actions of promotions, registered at boot with
// `registerAuditActions('promotions', PROMOTIONS_AUDIT_ACTIONS)`. A promotion's name and code are
// free text chosen by its owner and have no field here; money is always minor units with its
// currency. Every create, edit, pause, resume, budget change and review decision is recorded with
// the actor, the time and what changed.

/** `PENDING_APPROVAL` as an audit enum code: `pending-approval` (audit enums are lower-case). */
export type AuditCode<S extends string> = S extends `${infer A}_${infer B}`
  ? `${Lowercase<A>}-${AuditCode<B>}`
  : Lowercase<S>;
export const auditCode = <S extends string>(value: S): AuditCode<S> =>
  value.toLowerCase().replaceAll('_', '-') as AuditCode<S>;
const codesOf = <const L extends readonly string[]>(
  values: L,
): { [K in keyof L]: AuditCode<L[K] & string> } => values.map(auditCode) as never;

/** The audit target type of the Market switch. */
export const PROMOTIONS_SETTINGS_TARGET = 'promotions.market-settings';
export const PROMOTION_TARGET = 'promotions.promotion';
export const COUPON_TARGET = 'promotions.coupon';
export const APOLOGY_TARGET = 'promotions.apology-coupon';
export const GIFT_COUPON_TARGET = 'promotions.gift-coupon';
export const REFERRAL_PROGRAM_TARGET = 'promotions.referral-program';
export const REFERRAL_TARGET = 'promotions.referral';
export const PROMOTION_REVIEW_TARGET = 'promotions.promotion-review';
export const FIRST_ORDER_SETTINGS_TARGET = 'promotions.first-order-settings';
export const SHIPPING_THRESHOLD_TARGET = 'promotions.free-shipping-threshold';
export const FREE_SHIPPING_MODE_TARGET = 'promotions.free-shipping-mode';
export const SELLER_SHIPPING_THRESHOLD_TARGET = 'promotions.seller-free-shipping-threshold';

const stepUp = {
  stepUpSessionId: auditField.optional(auditField.id()),
  stepUpVerifiedAt: auditField.optional(auditField.instant()),
};

/** An admin moved the Market's promotions to another state. */
export const PromotionsStatusChanged = defineAuditAction({
  action: 'promotions.market-status.changed',
  targetType: PROMOTIONS_SETTINGS_TARGET,
  targetId: auditField.enumOf(['promotions-settings'] as const),
  actors: ['authenticated'],
  before: { status: auditField.enumOf(PROMOTIONS_STATUSES) },
  after: { status: auditField.enumOf(PROMOTIONS_STATUSES), ...stepUp },
});

/** What an audit row says about a promotion: its terms, never its name or code. */
const terms = {
  type: auditField.enumOf(codesOf(CREATABLE_TYPES)),
  status: auditField.enumOf(codesOf(PROMOTION_STATUSES)),
  funding: auditField.enumOf(codesOf(FUNDINGS)),
  platformSplitBps: auditField.optional(auditField.integer()),
  ownerSellerId: auditField.optional(auditField.id()),
  combinable: auditField.boolean(),
  /** The kind of goods it names, null for any; never which ones. */
  goodsTarget: auditField.optional(auditField.enumOf(codesOf(GOODS_TARGETS))),
  hasCode: auditField.boolean(),
  startsAt: auditField.instant(),
  endsAt: auditField.optional(auditField.instant()),
  /** The hours it runs in, on the clock of its owner: weekdays (ISO; none is no limit)... */
  hoursWeekdays: auditField.listOf(auditField.integer(), 7),
  /** ...and minutes after midnight. */
  hoursFromMinute: auditField.optional(auditField.integer()),
  hoursUntilMinute: auditField.optional(auditField.integer()),
  testMode: auditField.boolean(),
  specialCampaign: auditField.boolean(),
  rewardKind: auditField.enumOf(codesOf(REWARD_KINDS)),
  rewardBps: auditField.optional(auditField.integer()),
  rewardAmount: auditField.optional(auditField.money()),
  budget: auditField.optional(auditField.money()),
  /** GIFT_WITH_PURCHASE only: the product, its free units and the spend that earns it. */
  giftProductId: auditField.optional(auditField.id()),
  giftUnits: auditField.optional(auditField.integer()),
  giftMinSpend: auditField.optional(auditField.money()),
  /** Who a customer-group discount is for (never which group), and the days without an order. */
  segmentKind: auditField.optional(auditField.enumOf(codesOf(SEGMENT_KINDS))),
  segmentMinDays: auditField.optional(auditField.integer()),
  maxUsesPerCustomer: auditField.optional(auditField.integer()),
  /** A near-expiry sale only: what the pack says, and the end of that day on the seller's clock. */
  packDateKind: auditField.optional(auditField.enumOf(codesOf(PACK_DATE_KINDS))),
  packDateEndsAt: auditField.optional(auditField.instant()),
};

/** A promotion was created by its owner (a seller, or an admin for the platform). */
export const PromotionCreated = defineAuditAction({
  action: 'promotions.promotion.created',
  targetType: PROMOTION_TARGET,
  actors: ['authenticated', 'system'],
  after: { ...terms, ...stepUp },
});

/** A promotion's terms were edited. */
export const PromotionEdited = defineAuditAction({
  action: 'promotions.promotion.edited',
  targetType: PROMOTION_TARGET,
  actors: ['authenticated'],
  before: terms,
  after: { ...terms, ...stepUp },
});

/** A live promotion was paused, by its seller or by an admin. */
export const PromotionPaused = defineAuditAction({
  action: 'promotions.promotion.paused',
  targetType: PROMOTION_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(codesOf(PROMOTION_STATUSES)) },
  after: {
    status: auditField.enumOf(codesOf(PROMOTION_STATUSES)),
    pausedBy: auditField.enumOf(['admin', 'seller'] as const),
  },
});

/**
 * The budget of the marketing campaign a live promotion belongs to is used up, so the system paused
 * it. It counts as paused by an admin: only an admin starts it again.
 */
export const PromotionStoppedForBudget = defineAuditAction({
  action: 'promotions.promotion.stopped-for-budget',
  targetType: PROMOTION_TARGET,
  actors: ['system'],
  before: { status: auditField.enumOf(codesOf(PROMOTION_STATUSES)) },
  after: {
    status: auditField.enumOf(codesOf(PROMOTION_STATUSES)),
    pausedBy: auditField.enumOf(['admin', 'seller'] as const),
    campaignId: auditField.id(),
  },
});

/** A paused promotion went live again. */
export const PromotionResumed = defineAuditAction({
  action: 'promotions.promotion.resumed',
  targetType: PROMOTION_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(codesOf(PROMOTION_STATUSES)) },
  after: { status: auditField.enumOf(codesOf(PROMOTION_STATUSES)) },
});

/** An admin changed the total budget of a platform promotion. */
export const PromotionBudgetChanged = defineAuditAction({
  action: 'promotions.promotion.budget-changed',
  targetType: PROMOTION_TARGET,
  actors: ['authenticated'],
  before: { budget: auditField.optional(auditField.money()) },
  after: { budget: auditField.optional(auditField.money()), ...stepUp },
});

/** An admin generated a batch of codes; the codes themselves are never recorded. */
export const BatchCodesGenerated = defineAuditAction({
  action: 'promotions.batch-codes.generated',
  targetType: PROMOTION_TARGET,
  actors: ['authenticated'],
  after: {
    batchId: auditField.id(),
    count: auditField.integer(),
    maxUses: auditField.integer(),
    maxUsesPerAccount: auditField.integer(),
    ...stepUp,
  },
});

/** A seller opted in to, or withdrew from, a co-funded campaign. */
export const CoFundingOptInChanged = defineAuditAction({
  action: 'promotions.co-funding.changed',
  targetType: PROMOTION_TARGET,
  actors: ['authenticated'],
  before: { optedIn: auditField.boolean() },
  after: {
    optedIn: auditField.boolean(),
    sellerId: auditField.id(),
    /** On a join: the `updatedAt` of the terms the seller agreed to. */
    termsUpdatedAt: auditField.optional(auditField.instant()),
  },
});

/** The platform's promotion can give one buyer more than the limit: it waits for a second admin. */
export const PromotionApprovalRequested = defineAuditAction({
  action: 'promotions.promotion.approval-requested',
  targetType: PROMOTION_TARGET,
  actors: ['authenticated'],
  after: {
    approvalId: auditField.id(),
    worthForOneBuyer: auditField.money(),
    limit: auditField.money(),
    worthTogether: auditField.money(),
    limitTogether: auditField.money(),
    /** The larger budget of one that runs on meanwhile. */
    raisedBudget: auditField.optional(auditField.money()),
  },
});

/** A second admin approved it: it is live, or has its larger budget. */
export const PromotionApproved = defineAuditAction({
  action: 'promotions.promotion.approved',
  targetType: PROMOTION_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(codesOf(PROMOTION_STATUSES)) },
  after: {
    status: auditField.enumOf(codesOf(PROMOTION_STATUSES)),
    approvalId: auditField.id(),
    requestedBy: auditField.id(),
    worthForOneBuyer: auditField.money(),
    ...stepUp,
  },
});

/** A second admin declined it: it is stopped for good, or keeps the budget it had. */
export const PromotionApprovalDeclined = defineAuditAction({
  action: 'promotions.promotion.approval-declined',
  targetType: PROMOTION_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(codesOf(PROMOTION_STATUSES)) },
  after: {
    status: auditField.enumOf(codesOf(PROMOTION_STATUSES)),
    approvalId: auditField.id(),
    requestedBy: auditField.id(),
  },
});

/** An admin decided an entry of the seller-promotion review queue. */
export const PromotionReviewDecided = defineAuditAction({
  action: 'promotions.review.decided',
  targetType: PROMOTION_REVIEW_TARGET,
  actors: ['authenticated'],
  before: { promotionStatus: auditField.enumOf(codesOf(PROMOTION_STATUSES)) },
  after: {
    decision: auditField.enumOf(['approved', 'rejected'] as const),
    promotionStatus: auditField.enumOf(codesOf(PROMOTION_STATUSES)),
    promotionId: auditField.id(),
    // The reason only: the note to the seller is free text and stays out of the audit log.
    rejectionReason: auditField.optional(auditField.enumOf(codesOf(REJECTION_REASONS))),
  },
});

const firstOrder = {
  enabled: auditField.boolean(),
  kind: auditField.enumOf(codesOf(REWARD_KINDS)),
  percentBps: auditField.optional(auditField.integer()),
  amount: auditField.optional(auditField.money()),
  cap: auditField.optional(auditField.money()),
  minSpend: auditField.optional(auditField.money()),
  monthlyBudget: auditField.optional(auditField.money()),
};

/** An admin changed the first-order discount of the Market. */
export const FirstOrderSettingsChanged = defineAuditAction({
  action: 'promotions.first-order-settings.changed',
  targetType: FIRST_ORDER_SETTINGS_TARGET,
  targetId: auditField.enumOf(['first-order-settings'] as const),
  actors: ['authenticated'],
  before: firstOrder,
  after: { ...firstOrder, ...stepUp },
});

/**
 * An admin set, changed or cleared the free-shipping threshold of a delivery zone. The rows of one
 * bulk change share a `batchId`; it is null for a change made from the settings card.
 */
export const ShippingThresholdChanged = defineAuditAction({
  action: 'promotions.free-shipping-threshold.changed',
  targetType: SHIPPING_THRESHOLD_TARGET,
  actors: ['authenticated'],
  before: {
    areaId: auditField.id(),
    threshold: auditField.optional(auditField.money()),
    effective: auditField.money(),
  },
  after: {
    areaId: auditField.id(),
    threshold: auditField.optional(auditField.money()),
    effective: auditField.money(),
    batchId: auditField.optional(auditField.id()),
    ...stepUp,
  },
});

const freeShippingMode = {
  enabled: auditField.boolean(),
  mode: auditField.enumOf(['whole-cart', 'per-seller'] as const),
  default: auditField.money(),
  sellerDefault: auditField.money(),
  version: auditField.integer(),
};

/**
 * An admin turned free delivery on or off, or changed how it is earned, the Market's default
 * amount or the per-seller default.
 */
export const FreeShippingModeChanged = defineAuditAction({
  action: 'promotions.free-shipping-mode.changed',
  targetType: FREE_SHIPPING_MODE_TARGET,
  targetId: auditField.enumOf(['free-shipping-mode'] as const),
  actors: ['authenticated'],
  before: freeShippingMode,
  after: { ...freeShippingMode, ...stepUp },
});

/** An admin set, changed or cleared a seller's own free-delivery threshold (per-seller mode). */
export const SellerShippingThresholdChanged = defineAuditAction({
  action: 'promotions.seller-free-shipping-threshold.changed',
  targetType: SELLER_SHIPPING_THRESHOLD_TARGET,
  actors: ['authenticated'],
  before: {
    sellerId: auditField.id(),
    threshold: auditField.optional(auditField.money()),
    effective: auditField.money(),
  },
  after: {
    sellerId: auditField.id(),
    threshold: auditField.optional(auditField.money()),
    effective: auditField.money(),
    batchId: auditField.optional(auditField.id()),
    ...stepUp,
  },
});

/** A customer got a personal coupon. The customer is an id only. */
export const CouponGranted = defineAuditAction({
  action: 'promotions.coupon.granted',
  targetType: COUPON_TARGET,
  actors: ['authenticated', 'system'],
  after: {
    promotionId: auditField.id(),
    customerAccountId: auditField.id(),
    source: auditField.enumOf(codesOf(COUPON_SOURCES)),
    maxUses: auditField.integer(),
    amount: auditField.optional(auditField.money()),
    cap: auditField.optional(auditField.money()),
    minSpend: auditField.optional(auditField.money()),
    freeDelivery: auditField.optional(auditField.boolean()),
    endsAt: auditField.optional(auditField.instant()),
    testMode: auditField.boolean(),
    ...stepUp,
  },
});

/**
 * An admin cancelled a personal coupon; `uses` is how many orders hold it, which it keeps. An
 * apology says its order: cancelled unused, its amount is free again within the limits.
 */
export const CouponCancelled = defineAuditAction({
  action: 'promotions.coupon.cancelled',
  targetType: COUPON_TARGET,
  actors: ['authenticated'],
  after: {
    promotionId: auditField.id(),
    customerAccountId: auditField.id(),
    uses: auditField.integer(),
    source: auditField.enumOf(codesOf(COUPON_SOURCES)),
    orderId: auditField.optional(auditField.id()),
  },
});

/** What an audit row says about an apology: never the note, which may name the customer. */
const apology = {
  promotionId: auditField.id(),
  customerAccountId: auditField.id(),
  orderId: auditField.id(),
  amount: auditField.money(),
  reason: auditField.enumOf(codesOf(APOLOGY_REASONS)),
};

/** An admin gave an apology coupon within the limits. */
export const ApologyGiven = defineAuditAction({
  action: 'promotions.apology-coupon.given',
  targetType: APOLOGY_TARGET,
  actors: ['authenticated'],
  after: { ...apology, couponId: auditField.id() },
});

/** An admin asked for an apology coupon above a limit; no coupon exists yet. */
export const ApologyRequested = defineAuditAction({
  action: 'promotions.apology-coupon.requested',
  targetType: APOLOGY_TARGET,
  actors: ['authenticated'],
  after: { ...apology, overLimit: auditField.enumOf(codesOf(APOLOGY_LIMITS)) },
});

/** A second admin approved it: the coupon was given. */
export const ApologyApproved = defineAuditAction({
  action: 'promotions.apology-coupon.approved',
  targetType: APOLOGY_TARGET,
  actors: ['authenticated'],
  after: { ...apology, requestedBy: auditField.id(), couponId: auditField.id(), ...stepUp },
});

/** A second admin declined it. */
export const ApologyDeclined = defineAuditAction({
  action: 'promotions.apology-coupon.declined',
  targetType: APOLOGY_TARGET,
  actors: ['authenticated'],
  after: {
    ...apology,
    requestedBy: auditField.id(),
    declineReason: auditField.enumOf(codesOf(APOLOGY_DECLINE_REASONS)),
  },
});

/** What an audit row says about a gift coupon: the most it can cost, and never the note. */
const giftCoupon = {
  promotionId: auditField.id(),
  customerAccountId: auditField.id(),
  maxUses: auditField.integer(),
  value: auditField.money(),
};

/** An admin gave a gift coupon within the limits. */
export const GiftCouponGiven = defineAuditAction({
  action: 'promotions.gift-coupon.given',
  targetType: GIFT_COUPON_TARGET,
  actors: ['authenticated'],
  after: { ...giftCoupon, couponId: auditField.id() },
});

/** An admin asked for a gift coupon above a limit; no coupon exists yet. */
export const GiftCouponRequested = defineAuditAction({
  action: 'promotions.gift-coupon.requested',
  targetType: GIFT_COUPON_TARGET,
  actors: ['authenticated'],
  after: { ...giftCoupon, overLimit: auditField.enumOf(codesOf(GIFT_LIMITS)) },
});

/** A second admin approved it: the coupon was given. */
export const GiftCouponApproved = defineAuditAction({
  action: 'promotions.gift-coupon.approved',
  targetType: GIFT_COUPON_TARGET,
  actors: ['authenticated'],
  after: { ...giftCoupon, requestedBy: auditField.id(), couponId: auditField.id(), ...stepUp },
});

/** A second admin declined it. */
export const GiftCouponDeclined = defineAuditAction({
  action: 'promotions.gift-coupon.declined',
  targetType: GIFT_COUPON_TARGET,
  actors: ['authenticated'],
  after: {
    ...giftCoupon,
    requestedBy: auditField.id(),
    declineReason: auditField.enumOf(codesOf(GIFT_DECLINE_REASONS)),
  },
});

const referralReward = {
  credit: auditField.optional(auditField.money()),
  coupon: auditField.optional(auditField.money()),
  couponPromotionId: auditField.optional(auditField.id()),
  couponDays: auditField.optional(auditField.integer()),
  points: auditField.optional(auditField.integer()),
  pointsWorth: auditField.optional(auditField.money()),
};
const referralTerms = {
  version: auditField.integer(),
  enabled: auditField.boolean(),
  testMode: auditField.boolean(),
  minFirstOrder: auditField.optional(auditField.money()),
  qualifyWithinDays: auditField.integer(),
  maxRewardedPerReferrer: auditField.integer(),
  monthlyBudget: auditField.money(),
  referrerCredit: referralReward.credit,
  referrerCoupon: referralReward.coupon,
  referrerCouponPromotionId: referralReward.couponPromotionId,
  referrerCouponDays: referralReward.couponDays,
  referrerPoints: referralReward.points,
  referrerPointsWorth: referralReward.pointsWorth,
  refereeCredit: referralReward.credit,
  refereeCoupon: referralReward.coupon,
  refereeCouponPromotionId: referralReward.couponPromotionId,
  refereeCouponDays: referralReward.couponDays,
  refereePoints: referralReward.points,
  refereePointsWorth: referralReward.pointsWorth,
};

/** An admin published a version of the buyer referral reward; `before` is the version it replaces. */
export const ReferralProgramPublished = defineAuditAction({
  action: 'promotions.referral-program.published',
  targetType: REFERRAL_PROGRAM_TARGET,
  actors: ['authenticated'],
  before: { version: auditField.optional(auditField.integer()) },
  after: { ...referralTerms, ...stepUp },
});

const referralFindings = auditField.listOf(
  auditField.enumOf(codesOf(REFERRAL_FINDINGS)),
  REFERRAL_FINDINGS.length,
);
const heldReferral = {
  heldFor: auditField.listOf(
    auditField.enumOf(codesOf(REFERRAL_HOLD_REASONS)),
    REFERRAL_HOLD_REASONS.length,
  ),
  orderId: auditField.id(),
};

/** An admin wants a held referral released; the worker checks it once more before it pays. */
export const ReferralReleaseRequested = defineAuditAction({
  action: 'promotions.referral.release-requested',
  targetType: REFERRAL_TARGET,
  actors: ['authenticated'],
  after: heldReferral,
});

/** The worker released a held referral an admin wanted released, and reserved its rewards. */
export const ReferralReleased = defineAuditAction({
  action: 'promotions.referral.released',
  targetType: REFERRAL_TARGET,
  actors: ['system'],
  after: {
    ...heldReferral,
    requestedBy: auditField.id(),
    /** What stood against it and was overruled. */
    findings: referralFindings,
    /** The admin who had opened it again after a refusal. */
    reopenedBy: auditField.optional(auditField.id()),
    /** What both sides may get in all. */
    total: auditField.optional(auditField.money()),
  },
});

/** The worker did not release it: `findings` says why, and it waits for a person again. */
export const ReferralReleaseStopped = defineAuditAction({
  action: 'promotions.referral.release-stopped',
  targetType: REFERRAL_TARGET,
  actors: ['system'],
  after: {
    requestedBy: auditField.id(),
    findings: referralFindings,
  },
});

/** An admin refused a held referral: nobody is rewarded for it. */
export const ReferralRefused = defineAuditAction({
  action: 'promotions.referral.refused',
  targetType: REFERRAL_TARGET,
  actors: ['authenticated'],
  after: { ...heldReferral, reason: auditField.enumOf(codesOf(REFERRAL_REFUSAL_REASONS)) },
});

/** An admin opened a refused referral again: it waits for a person. The ticket is on the referral. */
export const ReferralReopened = defineAuditAction({
  action: 'promotions.referral.reopened',
  targetType: REFERRAL_TARGET,
  actors: ['authenticated'],
  after: {
    refusedFor: auditField.enumOf(codesOf(REFERRAL_REJECT_REASONS)),
    refusedAt: auditField.instant(),
    reason: auditField.enumOf(codesOf(REFERRAL_REOPEN_REASONS)),
    orderId: auditField.id(),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

const LIMIT_TARGET = 'promotions.promotion-limit';
/** The amount of a limit: money, or a whole number of days, friends or basis points. */
const LIMIT_VALUE = {
  money: auditField.optional(auditField.money()),
  number: auditField.optional(auditField.integer()),
};
const LIMIT_ASKED = {
  setting: auditField.enumOf(PROMOTION_LIMIT_NAMES),
  ...LIMIT_VALUE,
  /** Absent until a second admin approved it. */
  startsAt: auditField.optional(auditField.instant()),
};
const LIMIT_STEP_UP = {
  stepUpSessionId: auditField.id(),
  stepUpVerifiedAt: auditField.instant(),
};

/** An admin asked for another amount of a limit: `before` is the amount in force. */
export const PromotionLimitChanged = defineAuditAction({
  action: 'promotions.promotion-limit.change',
  targetType: LIMIT_TARGET,
  actors: ['authenticated'],
  before: LIMIT_VALUE,
  after: {
    ...LIMIT_ASKED,
    needsApproval: auditField.boolean(),
    reasonGiven: auditField.boolean(),
    ...LIMIT_STEP_UP,
  },
});

/** A second admin approved it: it starts 72 hours later. */
export const PromotionLimitApproved = defineAuditAction({
  action: 'promotions.promotion-limit.approve',
  targetType: LIMIT_TARGET,
  actors: ['authenticated'],
  before: LIMIT_VALUE,
  after: { ...LIMIT_ASKED, requestedBy: auditField.id(), ...LIMIT_STEP_UP },
});

/** An admin cancelled a change before its start: `after` is the amount that stays. */
export const PromotionLimitCancelled = defineAuditAction({
  action: 'promotions.promotion-limit.cancel',
  targetType: LIMIT_TARGET,
  actors: ['authenticated'],
  before: LIMIT_ASKED,
  after: { ...LIMIT_VALUE, reasonGiven: auditField.boolean(), ...LIMIT_STEP_UP },
});

export const PROMOTIONS_AUDIT_ACTIONS = [
  PromotionLimitChanged,
  PromotionLimitApproved,
  PromotionLimitCancelled,
  PromotionsStatusChanged,
  PromotionCreated,
  PromotionEdited,
  PromotionPaused,
  PromotionStoppedForBudget,
  PromotionResumed,
  PromotionBudgetChanged,
  PromotionApprovalRequested,
  PromotionApproved,
  PromotionApprovalDeclined,
  BatchCodesGenerated,
  CouponGranted,
  CouponCancelled,
  ApologyGiven,
  ApologyRequested,
  ApologyApproved,
  ApologyDeclined,
  GiftCouponGiven,
  GiftCouponRequested,
  GiftCouponApproved,
  GiftCouponDeclined,
  ReferralProgramPublished,
  ReferralReleaseRequested,
  ReferralReleased,
  ReferralReleaseStopped,
  ReferralRefused,
  ReferralReopened,
  CoFundingOptInChanged,
  PromotionReviewDecided,
  FirstOrderSettingsChanged,
  ShippingThresholdChanged,
  FreeShippingModeChanged,
  SellerShippingThresholdChanged,
] as const;
