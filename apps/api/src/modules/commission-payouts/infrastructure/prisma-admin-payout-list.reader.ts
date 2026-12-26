import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { AdminPayoutListReader } from '../application/ports/admin-payout-list.reader';
import {
  LISTED_STATES,
  type ListedState,
  type PayoutListCursor,
  type PayoutListFilter,
  type PayoutSlotCursor,
  type PayoutSort,
  type PayoutStateCounts,
} from '../domain/admin-payout-list';
import { toPayout } from './prisma-payout.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** The `from`/`to` window on the date the filter names (the creation unless it says slot). */
function dateWindow(filter: PayoutListFilter) {
  if (filter.from === null && filter.to === null) return {};
  const range = {
    ...(filter.from === null ? {} : { gte: toDate(filter.from) }),
    ...(filter.to === null ? {} : { lt: toDate(filter.to) }),
  };
  return filter.dateOn === 'slot' ? { slotAt: range } : { createdAt: range };
}

/** The rows of these listed states: a queued part by whether its split is approved. */
export function inListedStates(states: readonly ListedState[]) {
  const plain = states.filter((state) => state !== 'queued' && state !== 'queued-approved');
  const queued = [
    ...(states.includes('queued') ? [{ state: 'queued', approvedBy: null }] : []),
    ...(states.includes('queued-approved') ? [{ state: 'queued', approvedBy: { not: null } }] : []),
  ];
  const listed = { state: { in: plain } };
  return queued.length === 0 ? listed : { OR: [listed, ...queued] };
}

/** The WHERE of a filter; every branch keeps the Market's own rows only. */
function where(market: MarketContext, filter: PayoutListFilter) {
  const and: object[] = [];
  // The view and the one state are both kept, so a state outside the view matches nothing.
  if (filter.states !== null) and.push(inListedStates(filter.states));
  if (filter.state !== null) and.push({ state: filter.state });
  if (filter.sellerIds !== null) and.push({ sellerId: { in: [...filter.sellerIds] } });
  return {
    marketId: market.marketId,
    ...(filter.payoutId === null ? {} : { id: filter.payoutId }),
    ...(filter.sellerId === null ? {} : { sellerId: filter.sellerId }),
    ...(filter.approvalMode === null ? {} : { approvalMode: filter.approvalMode }),
    ...dateWindow(filter),
    ...(filter.minAmount === null && filter.maxAmount === null
      ? {}
      : {
          transferMinor: {
            ...(filter.minAmount === null ? {} : { gte: filter.minAmount }),
            ...(filter.maxAmount === null ? {} : { lte: filter.maxAmount }),
          },
        }),
    AND: and,
  };
}

/** The rows after a Previous/Next cursor, newest first on the cursor's own column. */
function afterCursor(after: PayoutListCursor | PayoutSlotCursor): object[] {
  // The plain bound lets the index start at the cursor; the OR keeps the tie order.
  if ('slotAt' in after) {
    const at = toDate(after.slotAt);
    return [
      { slotAt: { lte: at } },
      { OR: [{ slotAt: { lt: at } }, { slotAt: at, id: { lt: after.payoutId } }] },
    ];
  }
  const at = toDate(after.createdAt);
  return [
    { createdAt: { lte: at } },
    { OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: after.payoutId } }] },
  ];
}

function orderBy(sort: PayoutSort) {
  const tie = { id: sort.direction };
  switch (sort.key) {
    case 'amount':
      return [{ transferMinor: sort.direction }, tie];
    case 'state-changed':
      return [{ stateChangedAt: sort.direction }, tie];
    case 'slot':
      return [{ slotAt: sort.direction }, tie];
    default:
      return [{ createdAt: sort.direction }, tie];
  }
}

/**
 * {@link AdminPayoutListReader} on `commission_payouts.payouts` (and `payout_holds` for the
 * Release action), scoped by `marketId` in every `where`. Read-only.
 */
export class PrismaAdminPayoutListReader implements AdminPayoutListReader {
  constructor(private readonly prisma: PrismaService) {}

  async page(
    market: MarketContext,
    filter: PayoutListFilter,
    sort: PayoutSort,
    offset: number,
    limit: number,
    after: PayoutListCursor | PayoutSlotCursor | null = null,
  ) {
    const base = where(market, filter);
    const rows = await this.prisma.tx(market).commissionPayoutsPayout.findMany({
      where: after === null ? base : { ...base, AND: [...base.AND, ...afterCursor(after)] },
      orderBy: orderBy(sort),
      skip: offset,
      take: limit,
    });
    return rows.map(toPayout);
  }

  async idsPage(market: MarketContext, filter: PayoutListFilter, sort: PayoutSort, limit: number) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayout.findMany({
      where: where(market, filter),
      orderBy: orderBy(sort),
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id as Id<'Payout'>);
  }

  count(market: MarketContext, filter: PayoutListFilter) {
    return this.prisma.tx(market).commissionPayoutsPayout.count({ where: where(market, filter) });
  }

  async countByState(
    market: MarketContext,
    sellerId: Id<'Seller'> | null = null,
  ): Promise<PayoutStateCounts> {
    const payouts = this.prisma.tx(market).commissionPayoutsPayout;
    const where = { marketId: market.marketId, ...(sellerId === null ? {} : { sellerId }) };
    const groups = await payouts.groupBy({ by: ['state'], where, _count: { _all: true } });
    const counts = Object.fromEntries(LISTED_STATES.map((state) => [state, 0])) as Record<
      ListedState,
      number
    >;
    for (const group of groups) {
      if ((LISTED_STATES as readonly string[]).includes(group.state)) {
        counts[group.state as ListedState] = group._count._all;
      }
    }
    if (counts.queued > 0) {
      const approved = await payouts.count({
        where: { ...where, ...inListedStates(['queued-approved']) },
      });
      counts['queued-approved'] = approved;
      counts.queued = Math.max(0, counts.queued - approved);
    }
    return counts;
  }

  async byIds(market: MarketContext, ids: readonly Id<'Payout'>[]) {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).commissionPayoutsPayout.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
    });
    return rows.map(toPayout);
  }

  async activeAdminHolds(market: MarketContext, sellerIds: readonly Id<'Seller'>[]) {
    const holds = new Map<Id<'Seller'>, Id<'PayoutHold'>>();
    if (sellerIds.length === 0) return holds;
    const rows = await this.prisma.tx(market).commissionPayoutsPayoutHold.findMany({
      where: {
        marketId: market.marketId,
        sellerId: { in: [...sellerIds] },
        origin: 'admin',
        sellerOrderId: null,
        releasedAt: null,
      },
      select: { id: true, sellerId: true },
      orderBy: [{ placedAt: 'desc' }, { id: 'desc' }],
    });
    // Newest first: the first hold of a seller is the one its Release action releases.
    for (const row of rows) {
      const sellerId = row.sellerId as Id<'Seller'>;
      if (!holds.has(sellerId)) holds.set(sellerId, row.id as Id<'PayoutHold'>);
    }
    return holds;
  }
}
