import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PayoutAccountCaseRepository } from '../application/ports/payout-account-cases';
import type { PayoutAccountCase } from '../domain/payout-account-case';

const MAX_IDS = 100;
const OPEN = { closedAt: null } as const;

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime());
const orNull = <A, B>(value: A | null, map: (value: A) => B): B | null =>
  value === null ? null : map(value);

/** {@link PayoutAccountCaseRepository} on `sellers.payout_account_cases`. */
export class PrismaPayoutAccountCaseRepository implements PayoutAccountCaseRepository {
  constructor(private readonly prisma: PrismaService) {}

  async openOf(market: MarketContext, sellerIds: readonly Id<'Seller'>[]) {
    if (sellerIds.length > MAX_IDS) throw new RangeError('payout account cases: at most 100 ids');
    if (sellerIds.length === 0) return new Map<Id<'Seller'>, PayoutAccountCase>();
    const rows = await this.#table(market).findMany({
      where: { marketId: market.marketId, sellerId: { in: [...sellerIds] }, ...OPEN },
    });
    return new Map(
      rows.map((row): [Id<'Seller'>, PayoutAccountCase] => [
        row.sellerId as Id<'Seller'>,
        {
          id: row.id as Id<'SellerPayoutAccountCase'>,
          sellerId: row.sellerId as Id<'Seller'>,
          openedAt: toInstant(row.openedAt),
          dueAt: toInstant(row.dueAt),
          reviewAt: orNull(row.reviewAt, toInstant),
          timeZone: row.timeZone,
          stops: row.stops,
          checking: row.checking,
          toldAt: orNull(row.toldAt, toInstant),
          remindedAt: orNull(row.remindedAt, toInstant),
          stoppedNoticeAt: orNull(row.stoppedNoticeAt, toInstant),
          reviewNoticeAt: orNull(row.reviewNoticeAt, toInstant),
          version: row.version,
        },
      ]),
    );
  }

  async add(market: MarketContext, opened: PayoutAccountCase): Promise<boolean> {
    const { count } = await this.#table(market).createMany({
      data: [
        {
          ...opened,
          marketId: market.marketId,
          tenantId: market.tenantId,
          openedAt: toDate(opened.openedAt),
          dueAt: toDate(opened.dueAt),
          reviewAt: orNull(opened.reviewAt, toDate),
          toldAt: orNull(opened.toldAt, toDate),
          remindedAt: orNull(opened.remindedAt, toDate),
          stoppedNoticeAt: orNull(opened.stoppedNoticeAt, toDate),
          reviewNoticeAt: orNull(opened.reviewNoticeAt, toDate),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async change(market: MarketContext, next: PayoutAccountCase): Promise<boolean> {
    const { count } = await this.#table(market).updateMany({
      where: {
        marketId: market.marketId,
        sellerId: next.sellerId,
        id: next.id,
        version: next.version - 1,
        ...OPEN,
      },
      data: {
        stops: next.stops,
        checking: next.checking,
        remindedAt: orNull(next.remindedAt, toDate),
        stoppedNoticeAt: orNull(next.stoppedNoticeAt, toDate),
        reviewNoticeAt: orNull(next.reviewNoticeAt, toDate),
        version: next.version,
      },
    });
    return count === 1;
  }

  async close(
    market: MarketContext,
    { id, sellerId, version }: Pick<PayoutAccountCase, 'id' | 'sellerId' | 'version'>,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.#table(market).updateMany({
      where: { marketId: market.marketId, sellerId, id, version, ...OPEN },
      data: { closedAt: toDate(at), version: version + 1 },
    });
    return count === 1;
  }

  async closeUntold(
    market: MarketContext,
    { id, sellerId, version }: Pick<PayoutAccountCase, 'id' | 'sellerId' | 'version'>,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.#table(market).updateMany({
      where: { marketId: market.marketId, sellerId, id, version, toldAt: null, ...OPEN },
      data: { closedAt: toDate(at), version: version + 1 },
    });
    return count === 1;
  }

  async told(
    market: MarketContext,
    { id, sellerId }: Pick<PayoutAccountCase, 'id' | 'sellerId'>,
    at: Temporal.Instant,
  ): Promise<void> {
    // No new version: the job may change the case meanwhile, and this stamp takes nothing from it.
    await this.#table(market).updateMany({
      where: { marketId: market.marketId, sellerId, id, toldAt: null, ...OPEN },
      data: { toldAt: toDate(at) },
    });
  }

  async closeOpen(market: MarketContext, limit: number, at: Temporal.Instant): Promise<number> {
    const rows = await this.#table(market).findMany({
      where: { marketId: market.marketId, ...OPEN },
      orderBy: { sellerId: 'asc' },
      take: limit,
      select: { id: true },
    });
    if (rows.length === 0) return 0;
    const { count } = await this.#table(market).updateMany({
      where: { marketId: market.marketId, id: { in: rows.map((row) => row.id) }, ...OPEN },
      data: { closedAt: toDate(at), version: { increment: 1 } },
    });
    return count;
  }

  #table(market: MarketContext) {
    return this.prisma.tx(market).sellersPayoutAccountCase;
  }
}
