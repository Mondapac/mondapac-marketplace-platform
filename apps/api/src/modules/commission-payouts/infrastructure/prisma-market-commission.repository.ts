import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { CommissionPayoutsMarketCommissionVersion } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  MarketCommissionRepository,
  StoredMarketCommission,
} from '../application/ports/market-commission.repository';
import { isRateBps, type ExclusiveCommissionRule } from '../domain/commission';
import type { DatedValue } from '../domain/market-commission';

type Row = CommissionPayoutsMarketCommissionVersion;

const damaged = (): Error => new Error('commission-payouts.market-commission-invalid');

const rateOf = ({ rateBps }: Row): number => {
  if (!isRateBps(rateBps)) throw damaged();
  return rateBps;
};

/** All three values, or none of them: no lower commission. */
const ruleOf = ({ reductionBps, floorBps, months }: Row): ExclusiveCommissionRule | null => {
  if (reductionBps === null && floorBps === null && months === null) return null;
  if (reductionBps === null || floorBps === null || months === null) throw damaged();
  return { reductionBps, floorBps, months };
};

/**
 * {@link MarketCommissionRepository} on `commission_payouts.market_commission_versions`, scoped by
 * `marketId`. A Market has a handful of rows: one per decision of an admin.
 */
export class PrismaMarketCommissionRepository implements MarketCommissionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async versions(market: MarketContext): Promise<StoredMarketCommission> {
    const rows = await this.prisma.tx(market).commissionPayoutsMarketCommissionVersion.findMany({
      where: { marketId: market.marketId, cancelledAt: null },
    });
    const dated = <T>(setting: string, valueOf: (row: Row) => T): readonly DatedValue<T>[] =>
      rows
        .filter((row) => row.setting === setting)
        .map((row) => ({
          startsAt:
            row.startsAt === null
              ? null
              : Temporal.Instant.fromEpochMilliseconds(row.startsAt.getTime()),
          value: valueOf(row),
        }));
    return {
      generalRate: dated('general-rate', rateOf),
      exclusiveRule: dated('exclusive-customer', ruleOf),
    };
  }
}
