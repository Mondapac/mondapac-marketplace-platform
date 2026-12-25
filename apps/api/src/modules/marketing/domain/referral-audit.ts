import { auditField, defineAuditAction, money } from '@mondapac/shared-kernel';
import {
  RATE_STARTS,
  REFERRAL_HOLD_REASONS,
  REFERRAL_REJECT_REASONS,
  REFERRAL_STATUSES,
  type PublishedReferralTerms,
  type ReferralReward,
  type SellerReferral,
} from './seller-referral';
import { auditCode, codesOf } from './audit-codes';

// The audited actions of the shop referral (marketing plan PR 3.5). Ids, codes, numbers and money
// only; an invite code is never written.

export const SELLER_REFERRAL_TARGET = 'marketing.seller-referral';
export const SELLER_REFERRAL_LINK_TARGET = 'marketing.seller-referral-link';
export const SELLER_REFERRAL_TERMS_TARGET = 'marketing.seller-referral-terms';

const optionalInteger = auditField.optional(auditField.integer());
const optionalMoney = auditField.optional(auditField.money());

/** New terms were published. The target is the publication's own id; `version` names it. */
export const SellerReferralTermsPublished = defineAuditAction({
  action: 'marketing.seller-referral-terms.published',
  targetType: SELLER_REFERRAL_TERMS_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    version: auditField.integer(),
    open: auditField.boolean(),
    goal: auditField.money(),
    goalDays: auditField.integer(),
    yearlyLimit: auditField.integer(),
    referrerRateBps: optionalInteger,
    referrerRateMonths: optionalInteger,
    referrerRateCap: optionalMoney,
    referrerAmount: optionalMoney,
    referrerAmountMonths: optionalInteger,
    shopRateBps: optionalInteger,
    shopRateMonths: optionalInteger,
    shopRateCap: optionalMoney,
    shopAmount: optionalMoney,
    shopAmountMonths: optionalInteger,
    shopRateStart: auditField.enumOf(codesOf(RATE_STARTS)),
    stepUpSessionId: auditField.optional(auditField.id()),
    stepUpVerifiedAt: auditField.optional(auditField.instant()),
  },
});

export const SellerReferralLinkDrawn = defineAuditAction({
  action: 'marketing.seller-referral-link.drawn',
  targetType: SELLER_REFERRAL_LINK_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { sellerId: auditField.id(), replacedLinkId: auditField.optional(auditField.id()) },
});

export const SellerReferralJoined = defineAuditAction({
  action: 'marketing.seller-referral.joined',
  targetType: SELLER_REFERRAL_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    sellerId: auditField.id(),
    referringSellerId: auditField.id(),
    termsVersion: auditField.integer(),
  },
});

const status = auditField.enumOf(codesOf(REFERRAL_STATUSES));

/** The check (system) or an admin moved a referral: reached, held, expired or rejected. */
export const SellerReferralDecided = defineAuditAction({
  action: 'marketing.seller-referral.decided',
  targetType: SELLER_REFERRAL_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated', 'system'],
  before: { status },
  after: {
    status,
    holdReasons: auditField.listOf(
      auditField.enumOf(codesOf(REFERRAL_HOLD_REASONS)),
      REFERRAL_HOLD_REASONS.length,
    ),
    rejectReason: auditField.optional(auditField.enumOf(codesOf(REFERRAL_REJECT_REASONS))),
    /** False also when the referring shop had used its yearly limit. */
    referrerRewarded: auditField.boolean(),
    /** Set when an admin approved it. */
    stepUpSessionId: auditField.optional(auditField.id()),
    stepUpVerifiedAt: auditField.optional(auditField.instant()),
  },
});

export const REFERRAL_AUDIT_ACTIONS = [
  SellerReferralTermsPublished,
  SellerReferralLinkDrawn,
  SellerReferralJoined,
  SellerReferralDecided,
] as const;

export function auditReferralTermsOf(terms: PublishedReferralTerms) {
  const of = (minor: bigint | null | undefined) =>
    minor == null ? null : money(minor, terms.currency);
  const side = ({ rate, amount }: ReferralReward) => ({
    rateBps: rate?.rateBps ?? null,
    rateMonths: rate?.months ?? null,
    rateCap: of(rate?.capMinor),
    amount: of(amount?.amountMinor),
    amountMonths: amount?.months ?? null,
  });
  const [referrer, shop] = [side(terms.referrer), side(terms.shop)];
  return {
    version: terms.version,
    open: terms.open,
    goal: money(terms.goalMinor, terms.currency),
    goalDays: terms.goalDays,
    yearlyLimit: terms.yearlyLimit,
    referrerRateBps: referrer.rateBps,
    referrerRateMonths: referrer.rateMonths,
    referrerRateCap: referrer.rateCap,
    referrerAmount: referrer.amount,
    referrerAmountMonths: referrer.amountMonths,
    shopRateBps: shop.rateBps,
    shopRateMonths: shop.rateMonths,
    shopRateCap: shop.rateCap,
    shopAmount: shop.amount,
    shopAmountMonths: shop.amountMonths,
    shopRateStart: auditCode(terms.shopRateStart),
  };
}

export const auditReferralOf = (referral: SellerReferral) => ({
  status: auditCode(referral.status),
  holdReasons: referral.holdReasons.map(auditCode),
  rejectReason: referral.rejectReason === null ? null : auditCode(referral.rejectReason),
  referrerRewarded: referral.referrerReward !== null,
  stepUpSessionId: null,
  stepUpVerifiedAt: null,
});
