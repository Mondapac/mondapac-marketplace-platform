import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { CommissionPayoutsSellerSettingVersion } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SellerSettingRepository } from '../application/ports/seller-setting.repository';
import { valueAt, type DatedValue } from '../domain/market-commission';
import {
  isPayoutSetting,
  PAYOUT_SETTINGS,
  type DatedPayoutNumbers,
  type PayoutSetting,
} from '../domain/payout-settings';
import {
  isSellerSetting,
  SELLER_RATE_SETTING,
  type SellerSetting,
  type SellerSettingVersion,
} from '../domain/seller-setting';

type Row = CommissionPayoutsSellerSettingVersion;

const toInstant = (at: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(at.getTime());
const toDate = (at: Temporal.Instant): Date => new Date(at.epochMilliseconds);

/** Versions read by id in one statement. */
const FOLLOWED_BATCH = 1_000;

function toVersion(row: Row): SellerSettingVersion {
  const { setting, cancelledAt, cancelledBy, cancelReason } = row;
  if (!isSellerSetting(setting)) throw new Error('commission-payouts.seller-setting-invalid');
  return {
    id: row.id as Id<'SellerSettingVersion'>,
    sellerId: row.sellerId as Id<'Seller'>,
    setting,
    number: row.number === null ? null : Number(row.number),
    noticeHours: row.noticeHours,
    startsAt: row.startsAt === null ? null : toInstant(row.startsAt),
    supersedesId: row.supersedesId as Id<'SellerSettingVersion'> | null,
    createdAt: toInstant(row.createdAt),
    scheduledBy: row.scheduledBy as Id<'Account'> | null,
    reason: row.reason,
    cancelled:
      cancelledAt === null || cancelledBy === null || cancelReason === null
        ? null
        : { at: toInstant(cancelledAt), by: cancelledBy as Id<'Account'>, reason: cancelReason },
  };
}

/** The uncancelled rows as dated numbers, by setting. */
export function datedNumbers<T extends number | null>(
  rows: readonly {
    readonly setting: string;
    readonly startsAt: Date | null;
    readonly createdAt?: Date;
  }[],
  numberOf: (index: number) => T,
): DatedPayoutNumbers<T> {
  const found = Object.fromEntries(
    PAYOUT_SETTINGS.map((setting) => [setting, [] as DatedValue<T>[]]),
  ) as Record<PayoutSetting, DatedValue<T>[]>;
  rows.forEach(({ setting, startsAt, createdAt }, index) => {
    if (!isPayoutSetting(setting)) return;
    found[setting].push({
      startsAt: startsAt === null ? null : toInstant(startsAt),
      value: numberOf(index),
      ...(createdAt === undefined ? {} : { decidedAt: toInstant(createdAt) }),
    });
  });
  return found;
}

/** {@link SellerSettingRepository} on `commission_payouts.seller_setting_versions`. */
export class PrismaSellerSettingRepository implements SellerSettingRepository {
  constructor(private readonly prisma: PrismaService) {}

  async numbersOf(market: MarketContext, sellerId: Id<'Seller'>) {
    const rows = await this.prisma.tx(market).commissionPayoutsSellerSettingVersion.findMany({
      where: {
        ...{ marketId: market.marketId, sellerId, cancelledAt: null },
        setting: { in: [...PAYOUT_SETTINGS] },
      },
      select: { setting: true, startsAt: true, number: true },
    });
    return datedNumbers<number | null>(rows, (index) => {
      const { number } = rows[index]!;
      return number === null ? null : Number(number);
    });
  }

  async ratesOf(market: MarketContext, sellerIds: readonly Id<'Seller'>[] | null) {
    if (sellerIds === null) return this.#chains(market, SELLER_RATE_SETTING);
    if (sellerIds.length === 0) return new Map<Id<'Seller'>, DatedValue<number | null>[]>();
    return this.#chains(market, SELLER_RATE_SETTING, { in: [...sellerIds] });
  }

  async live(market: MarketContext, sellerId: Id<'Seller'>, settings: readonly SellerSetting[]) {
    const rows = await this.prisma.tx(market).commissionPayoutsSellerSettingVersion.findMany({
      where: {
        ...{ marketId: market.marketId, sellerId, cancelledAt: null },
        setting: { in: [...settings] },
      },
    });
    return rows.map(toVersion);
  }

  async history(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    settings: readonly SellerSetting[],
    limit: number,
  ) {
    const rows = await this.prisma.tx(market).commissionPayoutsSellerSettingVersion.findMany({
      where: {
        ...{ marketId: market.marketId, sellerId, startsAt: { not: null } },
        setting: { in: [...settings] },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toVersion);
  }

  async find(market: MarketContext, id: Id<'SellerSettingVersion'>) {
    const row = await this.prisma.tx(market).commissionPayoutsSellerSettingVersion.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : toVersion(row);
  }

  async add(market: MarketContext, versions: readonly SellerSettingVersion[]) {
    // One statement for each: the guard of the second reads the first.
    for (const { startsAt, createdAt, number, ...version } of versions) {
      await this.prisma.tx(market).commissionPayoutsSellerSettingVersion.create({
        data: {
          ...{ id: version.id, sellerId: version.sellerId, setting: version.setting },
          ...{ supersedesId: version.supersedesId, noticeHours: version.noticeHours },
          ...{ scheduledBy: version.scheduledBy, reason: version.reason },
          marketId: market.marketId,
          tenantId: market.tenantId,
          number: number === null ? null : BigInt(number),
          startsAt: startsAt === null ? null : toDate(startsAt),
          createdAt: toDate(createdAt),
        },
      });
    }
  }

  async cancel(
    market: MarketContext,
    id: Id<'SellerSettingVersion'>,
    { at, by, reason }: NonNullable<SellerSettingVersion['cancelled']>,
  ) {
    const { count } = await this.prisma
      .tx(market)
      .commissionPayoutsSellerSettingVersion.updateMany({
        where: { marketId: market.marketId, id, cancelledAt: null },
        data: { cancelledAt: toDate(at), cancelledBy: by, cancelReason: reason },
      });
    return count === 1;
  }

  async startedUnrecorded(market: MarketContext, now: Temporal.Instant, limit: number) {
    const rows = await this.prisma.tx(market).commissionPayoutsSellerSettingVersion.findMany({
      where: {
        marketId: market.marketId,
        cancelledAt: null,
        startsAt: { lte: toDate(now) },
        start: { is: null },
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toVersion);
  }

  async waiting(market: MarketContext, setting: SellerSetting, now: Temporal.Instant) {
    const rows = await this.prisma.tx(market).commissionPayoutsSellerSettingVersion.findMany({
      where: {
        marketId: market.marketId,
        ...{ setting, cancelledAt: null, startsAt: { gt: toDate(now) } },
      },
      orderBy: { sellerId: 'asc' },
    });
    const followed = rows.flatMap(({ supersedesId }) =>
      supersedesId === null ? [] : [supersedesId],
    );
    const numbers = new Map<string, number | null>();
    for (let i = 0; i < followed.length; i += FOLLOWED_BATCH) {
      const found = await this.prisma.tx(market).commissionPayoutsSellerSettingVersion.findMany({
        where: { marketId: market.marketId, id: { in: followed.slice(i, i + FOLLOWED_BATCH) } },
        select: { id: true, number: true },
      });
      for (const { id, number } of found) numbers.set(id, number === null ? null : Number(number));
    }
    return rows.map((row) => ({
      version: toVersion(row),
      before: numbers.get(row.supersedesId ?? '') ?? null,
    }));
  }

  async recordStart(market: MarketContext, id: Id<'SellerSettingVersion'>, at: Temporal.Instant) {
    const { count } = await this.prisma.tx(market).commissionPayoutsSellerSettingStart.createMany({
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

  async recent(market: MarketContext, since: Temporal.Instant) {
    // A version is cancelled before its start, so one that starts after `since` covers both cases.
    const rows = await this.prisma.tx(market).commissionPayoutsSellerSettingVersion.findMany({
      where: { marketId: market.marketId, startsAt: { gt: toDate(since) } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toVersion);
  }

  async keepingOwn(market: MarketContext, setting: SellerSetting, at: Temporal.Instant) {
    const sellers = await this.#chains(market, setting);
    const keeping = [...sellers].filter(
      ([, versions]) =>
        valueAt(versions, at) !== null &&
        versions.every(
          ({ startsAt, value }) =>
            value !== null ||
            startsAt === null ||
            startsAt.epochMilliseconds <= at.epochMilliseconds,
        ),
    );
    return new Set(keeping.map(([sellerId]) => sellerId));
  }

  async havingOwn(market: MarketContext, setting: SellerSetting, at: Temporal.Instant) {
    const sellers = await this.#chains(market, setting);
    const having = [...sellers].filter(([, versions]) => valueAt(versions, at) !== null);
    return new Set(having.map(([sellerId]) => sellerId));
  }

  /** The uncancelled numbers of one setting, by seller; of every seller of the Market, or of some. */
  async #chains(
    market: MarketContext,
    setting: SellerSetting,
    sellerId?: { readonly in: string[] },
  ): Promise<Map<Id<'Seller'>, DatedValue<number | null>[]>> {
    const rows = await this.prisma.tx(market).commissionPayoutsSellerSettingVersion.findMany({
      where: {
        ...{ marketId: market.marketId, setting, cancelledAt: null },
        ...(sellerId === undefined ? {} : { sellerId }),
      },
      select: { sellerId: true, startsAt: true, number: true },
    });
    const sellers = new Map<Id<'Seller'>, DatedValue<number | null>[]>();
    for (const row of rows) {
      const id = row.sellerId as Id<'Seller'>;
      const versions = sellers.get(id) ?? [];
      versions.push({
        startsAt: row.startsAt === null ? null : toInstant(row.startsAt),
        value: row.number === null ? null : Number(row.number),
      });
      sellers.set(id, versions);
    }
    return sellers;
  }
}
