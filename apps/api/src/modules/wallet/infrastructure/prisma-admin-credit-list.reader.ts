import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { AdminCreditListReader } from '../application/ports/admin-credit-list.reader';
import type { AdminCreditRecord } from '../application/ports/admin-credit.repository';
import { leftOf } from '../domain/credit-settlement';
import { ADMIN_CREDIT_STATUSES, type AdminCreditStatus } from '../domain/admin-credit';
import type {
  CreditListCursor,
  CreditListFilter,
  CreditSort,
  CreditStanding,
  CreditSummary,
  CreditStatusCounts,
} from '../domain/admin-credit-list';
import { toRecord } from './prisma-admin-credit.repository';
import { takenBackOf, takenBackOfGrants } from './taken-back';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** The WHERE of a filter; every branch keeps the Market's own rows only. */
function where(market: MarketContext, filter: CreditListFilter) {
  const and: object[] = [];
  // The view and the one status are both kept, so a status outside the view matches nothing.
  if (filter.statuses !== null) and.push({ status: { in: [...filter.statuses] } });
  if (filter.status !== null) and.push({ status: filter.status });
  if (filter.requestOrCustomerId !== null) {
    and.push({
      OR: [{ id: filter.requestOrCustomerId }, { customerAccountId: filter.requestOrCustomerId }],
    });
  }
  if (filter.customerIds !== null) {
    and.push({ customerAccountId: { in: [...filter.customerIds] } });
  }
  return {
    marketId: market.marketId,
    ...(filter.reason === null ? {} : { reasonCode: filter.reason }),
    ...(filter.approvalReason === null ? {} : { approvalReason: filter.approvalReason }),
    ...(filter.requestedBy === null ? {} : { requestedByAccountId: filter.requestedBy }),
    ...(filter.from === null && filter.to === null
      ? {}
      : {
          requestedAt: {
            ...(filter.from === null ? {} : { gte: toDate(filter.from) }),
            ...(filter.to === null ? {} : { lt: toDate(filter.to) }),
          },
        }),
    ...(filter.minAmount === null && filter.maxAmount === null
      ? {}
      : {
          amountMinor: {
            ...(filter.minAmount === null ? {} : { gte: filter.minAmount }),
            ...(filter.maxAmount === null ? {} : { lte: filter.maxAmount }),
          },
        }),
    AND: and,
  };
}

function orderBy(sort: CreditSort) {
  const tie = { id: sort.direction };
  switch (sort.key) {
    case 'amount':
      return [{ amountMinor: sort.direction }, tie];
    case 'expires':
      // Granted at once has no expiry: last either way.
      return [{ expiresAt: { sort: sort.direction, nulls: 'last' as const } }, tie];
    case 'decided':
      // Not decided yet: last either way.
      return [{ decidedAt: { sort: sort.direction, nulls: 'last' as const } }, tie];
    default:
      return [{ requestedAt: sort.direction }, tie];
  }
}

/**
 * {@link AdminCreditListReader} on `wallet.admin_credit_requests`, scoped by `marketId` in every
 * `where`. Read-only.
 */
export class PrismaAdminCreditListReader implements AdminCreditListReader {
  constructor(private readonly prisma: PrismaService) {}

  async page(
    market: MarketContext,
    filter: CreditListFilter,
    sort: CreditSort,
    offset: number,
    limit: number,
    after: CreditListCursor | null = null,
  ) {
    const base = where(market, filter);
    const rows = await this.prisma.tx(market).walletAdminCreditRequest.findMany({
      where:
        after === null
          ? base
          : {
              ...base,
              AND: [
                ...base.AND,
                // The plain bound lets the index start at the cursor; the OR keeps the tie order.
                { requestedAt: { lte: toDate(after.requestedAt) } },
                {
                  OR: [
                    { requestedAt: { lt: toDate(after.requestedAt) } },
                    { requestedAt: toDate(after.requestedAt), id: { lt: after.id } },
                  ],
                },
              ],
            },
      orderBy: orderBy(sort),
      skip: offset,
      take: limit,
    });
    return rows.map(toRecord);
  }

  async idsPage(market: MarketContext, filter: CreditListFilter, sort: CreditSort, limit: number) {
    const rows = await this.prisma.tx(market).walletAdminCreditRequest.findMany({
      where: where(market, filter),
      orderBy: orderBy(sort),
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id as Id<'WalletCreditRequest'>);
  }

  count(market: MarketContext, filter: CreditListFilter) {
    return this.prisma.tx(market).walletAdminCreditRequest.count({ where: where(market, filter) });
  }

  async countByStatus(market: MarketContext): Promise<CreditStatusCounts> {
    const groups = await this.prisma.tx(market).walletAdminCreditRequest.groupBy({
      by: ['status'],
      where: { marketId: market.marketId },
      _count: { _all: true },
    });
    const counts = Object.fromEntries(ADMIN_CREDIT_STATUSES.map((s) => [s, 0])) as Record<
      AdminCreditStatus,
      number
    >;
    for (const group of groups) {
      if ((ADMIN_CREDIT_STATUSES as readonly string[]).includes(group.status)) {
        counts[group.status as AdminCreditStatus] = group._count._all;
      }
    }
    return counts;
  }

  async byIds(market: MarketContext, ids: readonly Id<'WalletCreditRequest'>[]) {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).walletAdminCreditRequest.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
    });
    return rows.map(toRecord);
  }

  /** Three reads for all the credits together: their lots, their take-backs, what waits. */
  async grantStanding(
    market: MarketContext,
    grants: readonly Id<'WalletJournal'>[],
    now: Temporal.Instant,
  ) {
    if (grants.length === 0) return new Map();
    const tx = this.prisma.tx(market);
    const lots = await tx.walletLot.findMany({
      where: { marketId: market.marketId, journalId: { in: [...grants] } },
      select: { journalId: true, originalMinor: true, remainingMinor: true, expiresAt: true },
    });
    const takenBack = await takenBackOfGrants(tx, market, grants);
    return new Map(
      lots.map((lot) => [
        lot.journalId,
        {
          given: lot.originalMinor,
          takenBack: takenBack.get(lot.journalId) ?? 0n,
          left: leftOf(
            {
              remaining: lot.remainingMinor,
              expiresAt:
                lot.expiresAt === null
                  ? null
                  : Temporal.Instant.fromEpochMilliseconds(lot.expiresAt.getTime()),
            },
            now,
          ),
        },
      ]),
    );
  }

  async standing(
    market: MarketContext,
    credits: readonly AdminCreditRecord[],
    now: Temporal.Instant,
  ): Promise<ReadonlyMap<string, CreditStanding>> {
    const journals = credits.flatMap(({ journalId }) => (journalId === null ? [] : [journalId]));
    if (journals.length === 0) return new Map();
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    const lots = await tx.walletLot.findMany({
      where: { marketId, journalId: { in: journals } },
      select: { journalId: true, walletAccountId: true, remainingMinor: true, expiresAt: true },
    });
    const takenBack = await takenBackOf(
      tx,
      market,
      credits.map(({ id }) => id),
    );
    const waiting = await tx.walletCreditSettlementRequest.findMany({
      where: {
        marketId,
        walletAccountId: { in: [...new Set(lots.map((lot) => lot.walletAccountId))] },
        status: 'pending',
      },
      select: { walletAccountId: true },
    });
    const waits = new Set(waiting.map((row) => row.walletAccountId));
    const lotOf = new Map(lots.map((lot) => [lot.journalId, lot]));
    return new Map(
      credits.flatMap((credit) => {
        const lot = credit.journalId === null ? undefined : lotOf.get(credit.journalId);
        if (lot === undefined) return [];
        const expiresAt =
          lot.expiresAt === null
            ? null
            : Temporal.Instant.fromEpochMilliseconds(lot.expiresAt.getTime());
        return [
          [
            credit.id,
            {
              left: leftOf({ remaining: lot.remainingMinor, expiresAt }, now),
              takenBack: takenBack.get(credit.id) ?? 0n,
              requestWaits: waits.has(lot.walletAccountId),
            },
          ] as const,
        ];
      }),
    );
  }

  /**
   * The balances are one narrow row per wallet and are added up in one scan: an index on the amounts
   * would slow every movement of credit. The other two read their partial index.
   */
  async summary(
    market: MarketContext,
    now: Temporal.Instant,
    soon: Temporal.Instant,
  ): Promise<CreditSummary> {
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    const balances = await tx.walletBalance.aggregate({
      where: { marketId },
      _sum: { availableMinor: true, heldMinor: true },
    });
    const expiring = await tx.walletLot.aggregate({
      where: {
        marketId,
        source: 'promo',
        remainingMinor: { gt: 0n },
        expiresAt: { gt: toDate(now), lte: toDate(soon) },
      },
      _sum: { remainingMinor: true },
    });
    const waiting = await tx.walletAdminCreditRequest.aggregate({
      where: { marketId, status: 'pending', expiresAt: { gt: toDate(now) } },
      _sum: { amountMinor: true },
      _count: { _all: true },
    });
    return {
      owed: (balances._sum.availableMinor ?? 0n) + (balances._sum.heldMinor ?? 0n),
      expiresSoon: expiring._sum.remainingMinor ?? 0n,
      waiting: waiting._sum.amountMinor ?? 0n,
      waitingCount: waiting._count._all,
    };
  }
}
