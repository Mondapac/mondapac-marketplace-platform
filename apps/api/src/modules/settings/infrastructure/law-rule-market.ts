import type { MarketId } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { LawRuleMarket } from '../application/law-rules';

/** Where the law and tax rules of a Market start from (ADR-0076): its configuration. */
export function lawRuleMarketOf(markets: MarketRegistry, marketId: MarketId): LawRuleMarket {
  const { defaultCurrency: currency, timezone: timeZone, tax, sellers } = markets.get(marketId);
  const limits = tax?.invoice?.limitsMinor;
  const [startMonth, retentionDays] = [tax?.yearStartMonth, sellers?.taxEvidenceRetentionDays];
  const taxableAmount = tax?.platformDiscountEffect;
  const warning = tax?.sellerRegistrationWarning;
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
      'seller-registration-warning': warning ?? null,
    },
  };
}
