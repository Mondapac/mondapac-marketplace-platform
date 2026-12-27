import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { SafetyLimits, SafetyLimitsReader } from '../application/ports/safety-limits';

/** {@link SafetyLimitsReader} on the Market file. */
export class ConfigSafetyLimits implements SafetyLimitsReader {
  constructor(private readonly markets: MarketRegistry) {}

  of(market: MarketContext): SafetyLimits {
    const { payments, commissionPayouts } = this.markets.get(market.marketId);
    const money = (amount: { readonly amountMinor: number; readonly currency: string }) => ({
      amount: BigInt(amount.amountMinor),
      currency: amount.currency,
    });
    return {
      largestTransfer: payments === undefined ? null : money(payments.maxTransferAmount),
      dailyAlert: payments === undefined ? null : money(payments.dailyTransferAlertThreshold),
      bankChangeWaitHours: payments?.bankChangeCoolingOffHours ?? null,
      firstPayoutByAdmin: commissionPayouts?.payoutTerms?.firstPayoutManual ?? null,
    };
  }
}
