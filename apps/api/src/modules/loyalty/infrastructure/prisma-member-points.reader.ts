import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { MemberPoints, MemberPointsReader } from '../application/ports/member-points.reader';
import { INVITE_SIDES, type EntryKind } from '../domain/ledger';
import type { PointsMemberFilter, PointsMemberSort } from '../domain/member-points';
import { correctionOf } from './prisma-corrections.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

// An account can be there without an entry: a correction still waits for a second admin or was refused,
// or the buyer was erased without ever having points. Such a buyer is no member.
const VIEW: Readonly<Record<PointsMemberFilter['view'], Prisma.LoyaltyAccountWhereInput>> = {
  all: { closedAt: null, lastSeq: { gt: 0 } },
  usable: { closedAt: null, available: { gt: 0 } },
  waiting: { closedAt: null, pending: { gt: 0 } },
  short: { closedAt: null, available: { lt: 0 } },
  closed: { closedAt: { not: null }, lastSeq: { gt: 0 } },
};

const between = <T>(from: T | null, to: { readonly lte: T } | { readonly lt: T } | null) =>
  from === null && to === null ? undefined : { ...(from === null ? {} : { gte: from }), ...to };

function where(
  { marketId }: MarketContext,
  filter: PointsMemberFilter,
): Prisma.LoyaltyAccountWhereInput {
  const { view, minPoints, maxPoints, minPending, joinedFrom, joinedTo, accountIds } = filter;
  const available = between(minPoints, maxPoints === null ? null : { lte: maxPoints });
  const createdAt = between(
    joinedFrom && toDate(joinedFrom),
    joinedTo === null ? null : { lt: toDate(joinedTo) },
  );
  return {
    marketId,
    // The view and the filter may both narrow the same column.
    AND: [
      VIEW[view],
      ...(available === undefined ? [] : [{ available }]),
      ...(minPending === null ? [] : [{ pending: { gte: minPending } }]),
      ...(createdAt === undefined ? [] : [{ createdAt }]),
      ...(accountIds === null ? [] : [{ accountId: { in: [...accountIds] } }]),
    ],
  };
}

const COLUMN = { available: 'available', pending: 'pending', joined: 'createdAt' } as const;
const sumOf = (value: bigint | null | undefined): bigint => value ?? 0n;

/** {@link MemberPointsReader} on the `loyalty` tables, scoped by `marketId`. Read-only. */
export class PrismaMemberPointsReader implements MemberPointsReader {
  constructor(private readonly prisma: PrismaService) {}

  /** With the last entry of each, by its number: at most a page or a chunk of rows. */
  private async membersOf(
    market: MarketContext,
    rows: readonly Prisma.LoyaltyAccountGetPayload<object>[],
  ): Promise<readonly MemberPoints[]> {
    const moved = rows.filter(({ lastSeq }) => lastSeq > 0n);
    const entries =
      moved.length === 0
        ? []
        : await this.prisma.tx(market).loyaltyPointEntry.findMany({
            where: {
              marketId: market.marketId,
              OR: moved.map(({ accountId, lastSeq }) => ({ accountId, seq: lastSeq })),
            },
            select: { accountId: true, kind: true, recordedAt: true },
          });
    const last = new Map(entries.map((entry) => [entry.accountId, entry]));
    return rows.map((row) => {
      const entry = last.get(row.accountId);
      return {
        accountId: row.accountId as Id<'Account'>,
        available: row.available,
        pending: row.pending,
        joinedAt: toInstant(row.createdAt),
        closedAt: row.closedAt && toInstant(row.closedAt),
        lastChange:
          entry === undefined
            ? null
            : { kind: entry.kind as EntryKind, at: toInstant(entry.recordedAt) },
      };
    });
  }

  async page(
    market: MarketContext,
    filter: PointsMemberFilter,
    { key, direction }: PointsMemberSort,
    { offset, limit }: { readonly offset: number; readonly limit: number },
  ) {
    const rows = await this.prisma.tx(market).loyaltyAccount.findMany({
      where: where(market, filter),
      orderBy: [{ [COLUMN[key]]: direction }, { accountId: direction }],
      skip: offset,
      take: limit,
    });
    // An export only fixes who is in it here; it reads the rows again in chunks.
    return limit > MAX_WITH_LAST ? rows.map(withoutLast) : this.membersOf(market, rows);
  }

  count(market: MarketContext, filter: PointsMemberFilter) {
    return this.prisma.tx(market).loyaltyAccount.count({ where: where(market, filter) });
  }

  async byIds(market: MarketContext, accountIds: readonly Id<'Account'>[]) {
    if (accountIds.length === 0) return [];
    const rows = await this.prisma.tx(market).loyaltyAccount.findMany({
      where: { marketId: market.marketId, accountId: { in: [...accountIds] } },
    });
    return this.membersOf(market, rows);
  }

  async withPoints(market: MarketContext, limit: number) {
    const rows = await this.prisma.tx(market).loyaltyAccount.findMany({
      where: { marketId: market.marketId, ...VIEW.usable },
      orderBy: { accountId: 'asc' },
      take: limit,
      select: { accountId: true },
    });
    return rows.map(({ accountId }) => accountId as Id<'Account'>);
  }

  async entries(
    market: MarketContext,
    accountId: Id<'Account'>,
    before: bigint | null,
    limit: number,
  ) {
    const rows = await this.prisma.tx(market).loyaltyPointEntry.findMany({
      where: {
        marketId: market.marketId,
        accountId,
        ...(before === null ? {} : { seq: { lt: before } }),
      },
      orderBy: { seq: 'desc' },
      take: limit,
      include: {
        redemption: { select: { kind: true } },
        award: { select: { kind: true, orderId: true } },
        correction: true,
      },
    });
    return rows.map((row) => ({
      seq: row.seq,
      kind: row.kind as EntryKind,
      pendingDelta: row.pendingDelta,
      availableDelta: row.availableDelta,
      pendingAfter: row.pendingAfter,
      availableAfter: row.availableAfter,
      at: toInstant(row.recordedAt),
      orderId: (row.orderId ?? row.award?.orderId ?? null) as Id<'Order'> | null,
      activity: row.award?.kind ?? null,
      invite: row.sourceKind === 'INVITE' ? (INVITE_SIDES[Number(row.sourceStep)] ?? null) : null,
      shop: row.sourceKind === 'SHOP',
      reward: row.redemption?.kind ?? null,
      correction: row.correction && correctionOf(row.correction),
    }));
  }

  async totals(market: MarketContext) {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    const open = { marketId, closedAt: null };
    const usable = await tx.loyaltyAccount.aggregate({
      where: { ...open, available: { gt: 0 } },
      _sum: { available: true },
    });
    const short = await tx.loyaltyAccount.aggregate({
      where: { ...open, available: { lt: 0 } },
      _sum: { available: true },
    });
    const pending = await tx.loyaltyAccount.aggregate({ where: open, _sum: { pending: true } });
    const held = await tx.loyaltyRedemption.aggregate({
      where: { marketId, state: 'HELD' },
      _sum: { points: true },
    });
    return {
      usable: sumOf(usable._sum.available),
      short: sumOf(short._sum.available),
      pending: sumOf(pending._sum.pending),
      held: BigInt(held._sum.points ?? 0),
    };
  }

  async moved(market: MarketContext, from: Temporal.Instant, to: Temporal.Instant) {
    const tx = this.prisma.tx(market);
    const during = {
      marketId: market.marketId,
      recordedAt: { gte: toDate(from), lt: toDate(to) },
    };
    const kinds = await tx.loyaltyPointEntry.groupBy({
      by: ['kind'],
      where: during,
      _sum: { pendingDelta: true, availableDelta: true },
    });
    const up = await tx.loyaltyPointEntry.aggregate({
      where: { ...during, kind: 'CORRECTION', availableDelta: { gt: 0 } },
      _sum: { availableDelta: true },
    });
    const sums = (kind: EntryKind) => {
      const sum = kinds.find((one) => one.kind === kind)?._sum;
      return { pending: sumOf(sum?.pendingDelta), available: sumOf(sum?.availableDelta) };
    };
    const lost = (kind: EntryKind) => -(sums(kind).pending + sums(kind).available);
    const correctedUp = sumOf(up._sum.availableDelta);
    return {
      given: sums('PENDING').pending,
      used: lost('SPEND'),
      takenBack: lost('REVERSAL'),
      ended: lost('EXPIRY'),
      correctedUp,
      correctedDown: correctedUp - sums('CORRECTION').available,
    };
  }

  async movers(
    market: MarketContext,
    kind: 'PENDING' | 'SPEND',
    from: Temporal.Instant,
    to: Temporal.Instant,
    limit: number,
  ) {
    const buyers = await this.prisma.tx(market).loyaltyPointEntry.groupBy({
      by: ['accountId'],
      where: {
        marketId: market.marketId,
        kind,
        recordedAt: { gte: toDate(from), lt: toDate(to) },
      },
      // Points that went back are entries of the same kind.
      ...(kind === 'SPEND' ? { having: { availableDelta: { _sum: { lt: 0 } } } } : {}),
      orderBy: { accountId: 'asc' },
      take: limit,
    });
    return buyers.length;
  }

  async ending(market: MarketContext, now: Temporal.Instant) {
    const { _sum, _count } = await this.prisma.tx(market).loyaltyAccount.aggregate({
      where: { marketId: market.marketId, ...VIEW.usable, endsAt: { gt: toDate(now) } },
      _sum: { available: true },
      _count: { _all: true },
    });
    return { points: sumOf(_sum.available), buyers: _count._all };
  }

  async memberIds(market: MarketContext, limit: number) {
    const rows = await this.prisma.tx(market).loyaltyAccount.findMany({
      where: { marketId: market.marketId, ...VIEW.all },
      orderBy: { accountId: 'asc' },
      take: limit,
      select: { accountId: true },
    });
    return rows.map(({ accountId }) => accountId as Id<'Account'>);
  }
}

/** The most rows a page is read with its last change: a page of the list, or a chunk of an export. */
const MAX_WITH_LAST = 500;

const withoutLast = (row: Prisma.LoyaltyAccountGetPayload<object>): MemberPoints => ({
  accountId: row.accountId as Id<'Account'>,
  available: row.available,
  pending: row.pending,
  joinedAt: toInstant(row.createdAt),
  closedAt: row.closedAt && toInstant(row.closedAt),
  lastChange: null,
});
