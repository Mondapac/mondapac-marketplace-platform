import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  WalletLimits,
  WalletLimitsReader,
  WalletPolicy,
} from '../application/ports/wallet-policy';
import {
  isWalletLimitSetting,
  isWithinBounds,
  type WalletLimitSetting,
} from '../domain/wallet-limits';

/** {@link WalletLimitsReader} on `wallet.limit_versions`, over the Market file's starting values. */
export class PrismaWalletLimitsReader implements WalletLimitsReader {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: Pick<WalletPolicy, 'startingLimits'>,
  ) {}

  async inForceAt(market: MarketContext, at: Temporal.Instant): Promise<WalletLimits> {
    const starting = this.policy.startingLimits(market);
    if (starting === null) throw new Error('wallet.limits: the Market has no wallet settings');
    const rows = await this.prisma.tx(market).walletLimitVersion.findMany({
      where: {
        marketId: market.marketId,
        cancelledAt: null,
        startsAt: { lte: new Date(at.epochMilliseconds) },
      },
      orderBy: [{ setting: 'asc' }, { startsAt: 'desc' }, { id: 'desc' }],
      distinct: ['setting'],
      select: { setting: true, amount: true },
    });
    const set = new Map<WalletLimitSetting, bigint>();
    for (const { setting, amount } of rows) {
      // Checked by the database too: such a row is damage, and no caller goes on with a guess.
      if (!isWalletLimitSetting(setting) || !isWithinBounds(setting, amount)) {
        throw new Error('wallet.limits: a stored number is damaged');
      }
      set.set(setting, amount);
    }
    const amountOf = (setting: WalletLimitSetting, start: bigint) => set.get(setting) ?? start;
    const countOf = (setting: WalletLimitSetting, start: number) =>
      Number(set.get(setting) ?? start);
    return {
      balanceCapMinor: amountOf('balance-cap', starting.balanceCapMinor),
      promoExpiryMonths: countOf('promo-expiry-months', starting.promoExpiryMonths),
      adminIssueCapMinor: amountOf('admin-issue-cap', starting.adminIssueCapMinor),
      adminDailyCapMinor: amountOf('admin-daily-cap', starting.adminDailyCapMinor),
      adminRequestExpiryDays: countOf('request-expiry-days', starting.adminRequestExpiryDays),
      expiringSoonDays: countOf('expiring-soon-days', starting.expiringSoonDays),
      spendConfirmAboveMinor: amountOf('spend-confirm-above', starting.spendConfirmAboveMinor),
    };
  }
}
