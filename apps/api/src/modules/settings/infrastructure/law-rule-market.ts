import type { MarketId } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { LawRuleMarket } from '../application/law-rules';

/** Where the law and tax rules of a Market start from (ADR-0076): its configuration. */
export function lawRuleMarketOf(markets: MarketRegistry, marketId: MarketId): LawRuleMarket {
  const market = markets.get(marketId);
  const { defaultCurrency: currency, timezone: timeZone, tax, sellers, identity } = market;
  const limits = tax?.invoice?.limitsMinor;
  const [startMonth, retentionDays] = [tax?.yearStartMonth, sellers?.taxEvidenceRetentionDays];
  const applications = sellers?.applicationRetention;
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
      'seller-applications':
        applications === undefined
          ? null
          : {
              unfinishedMonths: applications.unfinishedMonths,
              rejectedMonths: applications.rejectedMonths,
            },
      'email-mark': { days: identity.erasedEmailMarkDays },
      'sign-in-records': { days: identity.signInRecordRetentionDays },
      'unverified-accounts': { days: identity.unverifiedAccountRetentionDays },
      // What the Privacy text says, in every Market until its admin decides otherwise.
      behaviour: { accountMonths: 12, guestDays: 30 },
      'diet-reports': { years: 2 },
      'platform-discount-tax': taxableAmount === undefined ? null : { taxableAmount },
    },
  };
}
