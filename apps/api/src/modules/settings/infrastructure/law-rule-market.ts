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
/** No customer is told until an admin decides so; then the days the Terms of use promise. */
const BUYER_TERMS = { whenTermsChange: 'not-told', noticeDays: 14 } as const;

/** Where the law and tax rules of a Market start from (ADR-0076): its configuration. */
export function lawRuleMarketOf(markets: MarketRegistry, marketId: MarketId): LawRuleMarket {
  const { defaultCurrency: currency, timezone: timeZone, tax, sellers } = markets.get(marketId);
  const { promotions, notifications, loyalty } = markets.get(marketId);
  const quiet = notifications?.marketingMail;
  const limits = tax?.invoice?.limitsMinor;
  const [startMonth, retentionDays] = [tax?.yearStartMonth, sellers?.taxEvidenceRetentionDays];
  const taxableAmount = tax?.platformDiscountEffect;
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
      'platform-discount-tax': taxableAmount === undefined ? null : { taxableAmount },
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
      'seller-terms-acceptance': SELLER_TERMS,
      'buyer-terms-notice': notifications?.termsPage === undefined ? null : BUYER_TERMS,
    },
  };
}
