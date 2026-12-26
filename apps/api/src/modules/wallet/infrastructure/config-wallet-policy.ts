import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type {
  WalletLimits,
  WalletPolicy,
  WalletSettings,
} from '../application/ports/wallet-policy';

/**
 * The confirmation limit of a Market whose config has no `spendAtCheckout`: every spend is confirmed.
 * Such a Market cannot take store credit at checkout, so nothing reads it.
 */
const CONFIRM_ALWAYS = 0;

/** The Market's wallet settings from Market config; none configured means unavailable. */
export class ConfigWalletPolicy implements WalletPolicy {
  constructor(private readonly markets: MarketRegistry) {}

  settings(market: MarketContext): WalletSettings | null {
    const config = this.markets.get(market.marketId);
    if (config.wallet === undefined) return null;
    return {
      currency: config.defaultCurrency,
      timeZone: config.timezone,
      // The same two switches as ordering's `storeCredit`: refunds must be able to give it back.
      spendsAtCheckout:
        config.wallet.spendAtCheckout?.enabled === true &&
        config.tax?.refundCredit?.enabled === true,
    };
  }

  startingLimits(market: MarketContext): WalletLimits | null {
    const { wallet } = this.markets.get(market.marketId);
    if (wallet === undefined) return null;
    return {
      balanceCapMinor: BigInt(wallet.balanceCapMinor),
      promoExpiryMonths: wallet.promoExpiryMonths,
      adminIssueCapMinor: BigInt(wallet.adminIssueCapMinor),
      adminDailyCapMinor: BigInt(wallet.adminDailyCapMinor),
      adminRequestExpiryDays: wallet.adminRequestExpiryDays,
      expiringSoonDays: wallet.expiringSoonDays,
      spendConfirmAboveMinor: BigInt(wallet.spendAtCheckout?.confirmAboveMinor ?? CONFIRM_ALWAYS),
    };
  }
}
