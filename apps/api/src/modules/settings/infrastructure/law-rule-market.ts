import { Temporal } from '@mondapac/shared-kernel';
import type { MarketId } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { LawRuleMarket } from '../application/law-rules';

/** Minutes after midnight of a time `HH:mm`. */
function minutesOf(time: string): number {
  const { hour, minute } = Temporal.PlainTime.from(time);
  return hour * 60 + minute;
}

/** The days of notice before a first change of the rule: buyers were told so (marketing plan 6.2). */
const POINTS_NOTICE_DAYS = 60;
const PLAN_NOTICE_DAYS = 30;
/** Marketing messages to one customer in a week, all kinds together (marketing plan PR 5.3). */
const MARKETING_MAILS = { maxMessages: 2, perDays: 7 };
/** Nobody is asked until an admin decides so; then the days the Seller terms promise. */
const SELLER_TERMS = { whenNew: 'not-asked', acceptDays: 30, reminderDays: 7 } as const;
/** Nothing follows until an admin decides so; then the days the Seller terms promise. */
const PAYOUT_ACCOUNT = {
  whenMissing: 'nothing',
  stopDays: 30,
  reminderDays: 7,
  reviewDays: 60,
} as const;
/** No customer is told until an admin decides so; then the days the Terms of use promise. */
const BUYER_TERMS = { whenTermsChange: 'not-told', noticeDays: 14 } as const;

/**
 * A note of its own for every return: the seller has it at once. The days are ours until the tax adviser
 * says how long a return may wait for the next invoice.
 */
const COMMISSION_RETURNED = { returnedCommission: 'own-document', maxWaitDays: 28 } as const;

/** Where the law and tax rules of a Market start from (ADR-0076): its configuration. */
export function lawRuleMarketOf(markets: MarketRegistry, marketId: MarketId): LawRuleMarket {
  const market = markets.get(marketId);
  const { defaultCurrency: currency, timezone: timeZone, tax, sellers, identity } = market;
  const { promotions, notifications, loyalty } = market;
  const quiet = notifications?.marketingMail;
  const limits = tax?.invoice?.limitsMinor;
  const [startMonth, retentionDays] = [tax?.yearStartMonth, sellers?.taxEvidenceRetentionDays];
  const applications = sellers?.applicationRetention;
  const [taxableAmount, commissionTax] = [tax?.platformDiscountEffect, tax?.commissionTaxMethod];
  const costs = tax?.ownCostsTax;
  const [warning, packageYears] = [
    tax?.sellerRegistrationWarning,
    tax?.accountingPackageRetentionYears,
  ];
  // Left out means on (ADR-0073 decision 3.4): only a Market that says off lets an unsettled seller sell.
  const { enforced = true, difference = 'warn' } = sellers?.taxRegistrationGate ?? {};
  return {
    currency,
    timeZone,
    starting: {
      'invoice-limits':
        limits === undefined
          ? null
          : { requiredMinor: limits.required, buyerDetailsMinor: limits.buyerDetails },
      'tax-year': startMonth === undefined ? null : { startMonth },
      'tax-status-evidence': retentionDays === undefined ? null : { retentionDays },
      'seller-applications':
        applications === undefined
          ? null
          : {
              unfinishedMonths: applications.unfinishedMonths,
              rejectedMonths: applications.rejectedMonths,
            },
      // What the text on the sell page and the Privacy text were written for (Hassan 6).
      'area-waiting-list': { months: 12 },
      'email-mark': { days: identity.erasedEmailMarkDays },
      'sign-in-records': { days: identity.signInRecordRetentionDays },
      'unverified-accounts': { days: identity.unverifiedAccountRetentionDays },
      // What the Privacy text says, in every Market until its admin decides otherwise.
      behaviour: { accountMonths: 12, guestDays: 30 },
      'diet-reports': { years: 2 },
      'accounting-packages': packageYears === undefined ? null : { years: packageYears },
      'platform-discount-tax': taxableAmount === undefined ? null : { taxableAmount },
      'commission-tax': commissionTax === undefined ? null : { commissionTax },
      'commission-returned': COMMISSION_RETURNED,
      'own-tax-costs': costs ?? null,
      'was-price': promotions?.wasPrice ?? null,
      'marketing-mail':
        quiet === undefined
          ? null
          : {
              ...MARKETING_MAILS,
              quietFrom: minutesOf(quiet.quietFrom),
              quietUntil: minutesOf(quiet.quietUntil),
            },
      'points-notice': loyalty === undefined ? null : { days: POINTS_NOTICE_DAYS },
      'plan-notice': { days: PLAN_NOTICE_DAYS },
      'seller-registration-warning': warning ?? null,
      'seller-terms-acceptance': SELLER_TERMS,
      'seller-payout-account': PAYOUT_ACCOUNT,
      'buyer-terms-notice': notifications?.termsPage === undefined ? null : BUYER_TERMS,
      'buying-gate': { gate: enforced ? 'on' : 'off', difference },
    },
  };
}
