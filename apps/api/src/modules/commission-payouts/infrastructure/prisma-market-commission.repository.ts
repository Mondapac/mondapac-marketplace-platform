import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { CommissionPayoutsMarketCommissionVersion } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  MarketCommissionRepository,
  StoredMarketCommission,
} from '../application/ports/market-commission.repository';
import { isRateBps, type ExclusiveCommissionRule } from '../domain/commission';
import type { DatedValue } from '../domain/market-commission';
import { MAX_DISPUTE_LEAD_DAYS, MIN_DISPUTE_LEAD_DAYS } from '../domain/seller-dispute';
import {
  COMMISSION_SETTINGS,
  isMarketCommissionSetting,
  type MarketCommissionSetting,
  type MarketCommissionValue,
  type MarketCommissionVersion,
} from '../domain/market-commission-change';
import { isPayoutSetting, PAYOUT_SETTINGS, type PayoutSetting } from '../domain/payout-settings';
import { readCategoryDifferences } from './prisma-category-difference.repository';
import { datedNumbers } from './prisma-seller-setting.repository';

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

const leadDaysOf = ({ leadDays }: Row): number => {
  if (leadDays === null || leadDays < MIN_DISPUTE_LEAD_DAYS || leadDays > MAX_DISPUTE_LEAD_DAYS) {
    throw damaged();
  }
  return leadDays;
};

const toInstant = (at: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(at.getTime());
const toDate = (at: Temporal.Instant): Date => new Date(at.epochMilliseconds);

const numberOf = ({ number }: Pick<Row, 'number'>): number => {
  if (number === null) throw damaged();
  return Number(number);
};

const VALUE_OF: Readonly<
  Record<Exclude<MarketCommissionSetting, PayoutSetting>, (row: Row) => MarketCommissionValue>
> = {
  'general-rate': (row) => ({ rateBps: rateOf(row) }),
  'exclusive-customer': ruleOf,
  'dispute-lead-days': (row) => ({ leadDays: leadDaysOf(row) }),
};
const valueOf = (setting: MarketCommissionSetting, row: Row): MarketCommissionValue =>
  isPayoutSetting(setting) ? { number: numberOf(row) } : VALUE_OF[setting](row);

/** The columns of a value; the ones it does not have stay null. */
const storedValue = (value: MarketCommissionValue) => {
  if (value === null) return {};
  return 'number' in value ? { number: BigInt(value.number) } : value;
};

const dated = <T>(row: Row, valueOf: (row: Row) => T): DatedValue<T> => ({
  startsAt: row.startsAt === null ? null : toInstant(row.startsAt),
  value: valueOf(row),
  decidedAt: toInstant(row.createdAt),
});

function toVersion(row: Row): MarketCommissionVersion {
  const { setting, cancelledAt, cancelledBy, cancelReason } = row;
  if (!isMarketCommissionSetting(setting)) throw damaged();
  return {
    id: row.id as Id<'MarketCommissionVersion'>,
    setting,
    value: valueOf(setting, row),
    startsAt: row.startsAt === null ? null : toInstant(row.startsAt),
    supersedesId: row.supersedesId as Id<'MarketCommissionVersion'> | null,
    createdAt: toInstant(row.createdAt),
    scheduledBy: row.scheduledBy as Id<'Account'> | null,
    reason: row.reason,
    cancelled:
      cancelledAt === null || cancelledBy === null || cancelReason === null
        ? null
        : { at: toInstant(cancelledAt), by: cancelledBy as Id<'Account'>, reason: cancelReason },
  };
}

/**
 * {@link MarketCommissionRepository} on `commission_payouts.market_commission_versions`, scoped by
 * `marketId`. A Market has a handful of rows: one per decision of an admin.
 */
export class PrismaMarketCommissionRepository implements MarketCommissionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async versions(market: MarketContext): Promise<StoredMarketCommission> {
    const rows = await this.prisma.tx(market).commissionPayoutsMarketCommissionVersion.findMany({
      where: {
        marketId: market.marketId,
        setting: { in: [...COMMISSION_SETTINGS] },
        cancelledAt: null,
      },
    });
    const of = (setting: MarketCommissionSetting) => rows.filter((row) => row.setting === setting);
    return {
      generalRate: of('general-rate').map((row) => dated(row, rateOf)),
      exclusiveRule: of('exclusive-customer').map((row) => dated(row, ruleOf)),
    };
  }

  async payoutNumbers(market: MarketContext) {
    const rows = await this.prisma.tx(market).commissionPayoutsMarketCommissionVersion.findMany({
      where: {
        marketId: market.marketId,
        cancelledAt: null,
        setting: { in: [...PAYOUT_SETTINGS] },
      },
      select: { setting: true, startsAt: true, number: true, createdAt: true },
    });
    return datedNumbers(rows, (index) => numberOf(rows[index]!));
  }

  async disputeLeadDays(market: MarketContext) {
    const rows = await this.prisma.tx(market).commissionPayoutsMarketCommissionVersion.findMany({
      where: { marketId: market.marketId, setting: 'dispute-lead-days', cancelledAt: null },
    });
    return rows.map((row) => dated(row, leadDaysOf));
  }

  categoryDifferences(market: MarketContext) {
    return readCategoryDifferences(this.prisma.tx(market), market);
  }

  async live(market: MarketContext) {
    const rows = await this.prisma.tx(market).commissionPayoutsMarketCommissionVersion.findMany({
      where: { marketId: market.marketId, cancelledAt: null },
    });
    return rows.map(toVersion);
  }

  async history(market: MarketContext, limit: number) {
    const rows = await this.prisma.tx(market).commissionPayoutsMarketCommissionVersion.findMany({
      where: { marketId: market.marketId, startsAt: { not: null } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toVersion);
  }

  async find(market: MarketContext, id: Id<'MarketCommissionVersion'>) {
    const row = await this.prisma.tx(market).commissionPayoutsMarketCommissionVersion.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : toVersion(row);
  }

  async add(market: MarketContext, versions: readonly MarketCommissionVersion[]) {
    // One statement for each: the guard of the second reads the first.
    for (const { id, setting, value, startsAt, ...version } of versions) {
      await this.prisma.tx(market).commissionPayoutsMarketCommissionVersion.create({
        data: {
          id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          setting,
          ...storedValue(value),
          startsAt: startsAt === null ? null : toDate(startsAt),
          supersedesId: version.supersedesId,
          createdAt: toDate(version.createdAt),
          scheduledBy: version.scheduledBy,
          reason: version.reason,
        },
      });
    }
  }

  async cancel(
    market: MarketContext,
    id: Id<'MarketCommissionVersion'>,
    { at, by, reason }: NonNullable<MarketCommissionVersion['cancelled']>,
  ) {
    const { count } = await this.prisma
      .tx(market)
      .commissionPayoutsMarketCommissionVersion.updateMany({
        where: { marketId: market.marketId, id, cancelledAt: null },
        data: { cancelledAt: toDate(at), cancelledBy: by, cancelReason: reason },
      });
    return count === 1;
  }

  async startedUnrecorded(market: MarketContext, now: Temporal.Instant) {
    const rows = await this.prisma.tx(market).commissionPayoutsMarketCommissionVersion.findMany({
      where: {
        marketId: market.marketId,
        cancelledAt: null,
        startsAt: { lte: toDate(now) },
        start: { is: null },
      },
      orderBy: { startsAt: 'asc' },
    });
    return rows.map(toVersion);
  }

  async recordStart(
    market: MarketContext,
    id: Id<'MarketCommissionVersion'>,
    at: Temporal.Instant,
  ) {
    const { count } = await this.prisma
      .tx(market)
      .commissionPayoutsMarketCommissionStart.createMany({
        data: [
          {
            versionId: id,
            marketId: market.marketId,
            tenantId: market.tenantId,
            recordedAt: toDate(at),
          },
        ],
        skipDuplicates: true,
      });
    return count === 1;
  }
}
