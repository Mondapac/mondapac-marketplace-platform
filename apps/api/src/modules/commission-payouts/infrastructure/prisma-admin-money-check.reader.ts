import { parseId } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CommissionPayoutsMoneyCheckDifference as Row } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { AdminMoneyCheckReader } from '../application/ports/admin-money-check.reader';
import type {
  ListedDifference,
  MoneyDifferenceCursor,
  MoneyDifferenceFilter,
  MoneyDifferenceSort,
  MoneyDifferenceStatus,
} from '../domain/admin-money-check-list';
import type { MoneyCheckName, MoneyCloseReason, NotRunReason } from '../domain/money-check';
import { fromDay, toDate, toDay, toDifference, toInstant } from './prisma-money-check.repository';

const STATUS_WHERE = {
  open: { goneAt: null, closedAt: null },
  cleared: { goneAt: { not: null }, closedAt: null },
  closed: { closedAt: { not: null } },
} as const satisfies Record<MoneyDifferenceStatus, object>;

const toListed = (row: Row): ListedDifference => ({
  ...toDifference(row),
  firstDay: toDay(row.firstDay),
  foundAt: toInstant(row.foundAt),
  closedBy: row.closedBy as Id<'Account'> | null,
  // The CHECK keeps it to the known words.
  closeReason: row.closeReason as MoneyCloseReason | null,
});

function where(market: MarketContext, filter: MoneyDifferenceFilter) {
  const { reference } = filter;
  // Our ids are lower case; Stripe's are not to be touched.
  const id = reference === null ? null : parseId(reference.toLowerCase());
  return {
    marketId: market.marketId,
    ...(filter.status === null ? {} : STATUS_WHERE[filter.status]),
    ...(filter.check === null ? {} : { checkName: filter.check }),
    ...(filter.sellerIds === null ? {} : { sellerId: { in: [...filter.sellerIds] } }),
    ...(filter.from === null && filter.to === null
      ? {}
      : {
          foundAt: {
            ...(filter.from === null ? {} : { gte: toDate(filter.from) }),
            ...(filter.to === null ? {} : { lt: toDate(filter.to) }),
          },
        }),
    ...(reference === null
      ? {}
      : {
          OR: [
            { subjectRef: id?.ok === true ? id.value : reference },
            { providerRef: reference },
            ...(id?.ok === true ? [{ id: id.value }, { orderId: id.value }] : []),
          ],
        }),
  };
}

const orderBy = ({ key, direction }: MoneyDifferenceSort) => [
  key === 'found' ? { foundAt: direction } : { lastFoundAt: direction },
  { id: direction },
];

/** {@link AdminMoneyCheckReader} on `money_check_runs` and `money_check_differences`. */
export class PrismaAdminMoneyCheckReader implements AdminMoneyCheckReader {
  constructor(private readonly prisma: PrismaService) {}

  private differences(market: MarketContext) {
    return this.prisma.tx(market).commissionPayoutsMoneyCheckDifference;
  }

  async runsSince(market: MarketContext, since: Temporal.PlainDate) {
    const rows = await this.prisma.tx(market).commissionPayoutsMoneyCheckRun.groupBy({
      by: ['checkName', 'day', 'reasonCode', 'truncated'],
      where: { marketId: market.marketId, day: { gte: fromDay(since) } },
      _max: { startedAt: true, finishedAt: true },
    });
    return rows.map((row) => ({
      check: row.checkName as MoneyCheckName,
      day: toDay(row.day),
      notRun: row.reasonCode as NotRunReason | null,
      truncated: row.truncated,
      startedAt: toInstant(row._max.startedAt!),
      finishedAt: toInstant(row._max.finishedAt!),
    }));
  }

  async open(market: MarketContext, limit: number) {
    const rows = await this.differences(market).findMany({
      where: { marketId: market.marketId, ...STATUS_WHERE.open },
      take: limit,
    });
    return rows.map(toListed);
  }

  async countOpenByCheck(market: MarketContext) {
    const groups = await this.differences(market).groupBy({
      by: ['checkName'],
      where: { marketId: market.marketId, ...STATUS_WHERE.open },
      _count: { _all: true },
    });
    return new Map(groups.map((row) => [row.checkName as MoneyCheckName, row._count._all]));
  }

  async countByStatus(market: MarketContext) {
    const count = (status: MoneyDifferenceStatus) =>
      this.differences(market).count({
        where: { marketId: market.marketId, ...STATUS_WHERE[status] },
      });
    const [open, cleared, closed] = await Promise.all([
      count('open'),
      count('cleared'),
      count('closed'),
    ]);
    return { open, cleared, closed };
  }

  async page(
    market: MarketContext,
    filter: MoneyDifferenceFilter,
    sort: MoneyDifferenceSort,
    offset: number,
    limit: number,
    after: MoneyDifferenceCursor | null = null,
  ) {
    const base = where(market, filter);
    const rows = await this.differences(market).findMany({
      where:
        after === null
          ? base
          : {
              AND: [
                base,
                // The plain bound lets the index start at the cursor; the OR keeps the tie order.
                { foundAt: { lte: toDate(after.foundAt) } },
                {
                  OR: [
                    { foundAt: { lt: toDate(after.foundAt) } },
                    { foundAt: toDate(after.foundAt), id: { lt: after.id } },
                  ],
                },
              ],
              marketId: market.marketId,
            },
      orderBy: orderBy(sort),
      skip: offset,
      take: limit,
    });
    return rows.map(toListed);
  }

  async idsPage(
    market: MarketContext,
    filter: MoneyDifferenceFilter,
    sort: MoneyDifferenceSort,
    limit: number,
  ) {
    const rows = await this.differences(market).findMany({
      where: where(market, filter),
      orderBy: orderBy(sort),
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id as Id<'MoneyDifference'>);
  }

  count(market: MarketContext, filter: MoneyDifferenceFilter) {
    return this.differences(market).count({ where: where(market, filter) });
  }

  async byIds(market: MarketContext, ids: readonly Id<'MoneyDifference'>[]) {
    if (ids.length === 0) return [];
    const rows = await this.differences(market).findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
    });
    return rows.map(toListed);
  }

  async close(
    market: MarketContext,
    id: Id<'MoneyDifference'>,
    closed: Parameters<AdminMoneyCheckReader['close']>[2],
  ) {
    const { count } = await this.differences(market).updateMany({
      where: { marketId: market.marketId, id, ...STATUS_WHERE.open },
      data: { closedAt: toDate(closed.at), closedBy: closed.by, closeReason: closed.reason },
    });
    return count === 1;
  }
}
