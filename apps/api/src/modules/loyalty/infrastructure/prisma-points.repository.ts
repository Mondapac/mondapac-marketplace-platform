import { Temporal } from '@mondapac/shared-kernel';
import type { Id, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  DuePart,
  OrderDecision,
  PointsRepository,
} from '../application/ports/points.repository';
import {
  INVITE_SIDES,
  type InviteSide,
  type PointEntry,
  type PointsAccount,
} from '../domain/ledger';
import type { GivenAt, OrderPoints, OrderPointsState } from '../domain/order-points';
import { parseActivities } from '../domain/activities';
import { parseRateRows } from '../domain/program-terms';
import { dayColumn, dayOf } from './day-column';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const instantOrNull = (date: Date | null) => (date === null ? null : toInstant(date));
const dateOrNull = (instant: Temporal.Instant | null) =>
  instant === null ? null : toDate(instant);

const accountOf = (row: Prisma.LoyaltyAccountGetPayload<object>): PointsAccount => ({
  accountId: row.accountId as Id<'Account'>,
  pending: row.pending,
  available: row.available,
  lastSeq: row.lastSeq,
  closedAt: instantOrNull(row.closedAt),
  activeAt: toInstant(row.activeAt ?? row.createdAt),
  endsAt: instantOrNull(row.endsAt),
  ended: row.endedAt && { points: row.endedPoints, at: toInstant(row.endedAt) },
});

const partOf = (row: Prisma.LoyaltyOrderPointsGetPayload<object>): OrderPoints => ({
  sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
  orderId: row.orderId as Id<'Order'>,
  accountId: row.accountId as Id<'Account'>,
  currency: row.currency,
  goods: row.goodsMinor,
  given: row.given,
  reversed: row.reversed,
  programVersion: row.programVersion,
  plan:
    row.planId === null || row.planKey === null
      ? null
      : { id: row.planId as Id<'MembershipPlan'>, key: row.planKey },
  rate: row.rate,
  state: row.state as OrderPointsState,
  checkAt: instantOrNull(row.checkAt),
  placedAt: toInstant(row.placedAt),
  shop:
    row.sellerId === null || row.month === null
      ? null
      : { sellerId: row.sellerId as Id<'Seller'>, month: dayOf(row.month) },
  settledAt: instantOrNull(row.settledAt),
});

const givenAtColumns = ({ programVersion, plan, rate }: GivenAt) => ({
  programVersion,
  planId: plan?.id ?? null,
  planKey: plan?.key ?? null,
  rate,
});

function sourceColumns(entry: PointEntry) {
  const { purchase, redemptionId, awardId, correctionId, invite, shopPart, accountId } = entry;
  if (purchase !== null) return { sourceKind: 'SELLER_ORDER', sourceId: purchase.sellerOrderId };
  if (redemptionId !== null) return { sourceKind: 'REDEMPTION', sourceId: redemptionId };
  if (awardId !== null) return { sourceKind: 'ACTIVITY', sourceId: awardId };
  if (correctionId !== null) return { sourceKind: 'CORRECTION', sourceId: correctionId };
  if (invite !== null) return { sourceKind: 'INVITE', sourceId: invite.referralId };
  if (shopPart !== null) return { sourceKind: 'SHOP', sourceId: shopPart };
  return { sourceKind: 'ACCOUNT', sourceId: accountId };
}

/**
 * {@link PointsRepository} on the `loyalty` tables, scoped by `marketId` in every `where`. The
 * account lock is a no-change update (as wallet's balance lock), held until the unit ends.
 */
export class PrismaPointsRepository implements PointsRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ids: IdGenerator,
  ) {}

  async programAt(market: MarketContext, at: Temporal.Instant) {
    const row = await this.prisma.tx(market).loyaltyProgramVersion.findFirst({
      where: { marketId: market.marketId, effectiveFrom: { lte: toDate(at) }, cancellation: null },
      orderBy: [{ effectiveFrom: 'desc' }, { version: 'desc' }],
    });
    if (row === null) return null;
    const rows = parseRateRows(row.rates);
    const activities = parseActivities(row.activities);
    if (rows === null || activities === undefined)
      throw new Error(`loyalty: the rates of version ${row.version} are unreadable`);
    return {
      version: row.version,
      currency: row.currency,
      effectiveFrom: toInstant(row.effectiveFrom),
      rows,
      activities,
    };
  }

  async decide(
    market: MarketContext,
    orderId: Id<'Order'>,
    decision: OrderDecision,
    now: Temporal.Instant,
  ) {
    const inserted = await this.prisma.tx(market).loyaltyOrderDecision.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          orderId,
          outcome: decision.outcome,
          reason: decision.outcome === 'NOTHING' ? decision.reason : null,
          decidedAt: toDate(now),
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }

  async lockAccount(
    market: MarketContext,
    accountId: Id<'Account'>,
    create: { readonly at: Temporal.Instant } | null,
  ) {
    const tx = this.prisma.tx(market);
    if (create !== null) {
      await tx.loyaltyAccount.createMany({
        data: [
          {
            marketId: market.marketId,
            tenantId: market.tenantId,
            accountId,
            pending: 0n,
            available: 0n,
            lastSeq: 0n,
            createdAt: toDate(create.at),
          },
        ],
        skipDuplicates: true,
      });
    }
    const [row] = await tx.loyaltyAccount.updateManyAndReturn({
      where: { marketId: market.marketId, accountId },
      data: { lastSeq: { increment: 0n } },
    });
    return row === undefined ? null : accountOf(row);
  }

  async findAccount(market: MarketContext, accountId: Id<'Account'>) {
    const row = await this.prisma.tx(market).loyaltyAccount.findFirst({
      where: { marketId: market.marketId, accountId },
    });
    return row && accountOf(row);
  }

  async hasInvite(market: MarketContext, referralId: Id<'Referral'>, side: InviteSide) {
    const row = await this.prisma.tx(market).loyaltyPointEntry.findFirst({
      where: {
        marketId: market.marketId,
        sourceKind: 'INVITE',
        sourceId: referralId,
        kind: 'FINAL',
        sourceStep: BigInt(INVITE_SIDES.indexOf(side)),
      },
      select: { id: true },
    });
    return row !== null;
  }

  async saveMovement(
    market: MarketContext,
    account: PointsAccount,
    entries: readonly PointEntry[],
    now: Temporal.Instant,
  ) {
    const tx = this.prisma.tx(market);
    if (entries.length > 0) {
      await tx.loyaltyPointEntry.createMany({
        data: entries.map((entry) => ({
          id: this.ids.next(),
          marketId: market.marketId,
          tenantId: market.tenantId,
          accountId: entry.accountId,
          seq: entry.seq,
          kind: entry.kind,
          pendingDelta: entry.pendingDelta,
          availableDelta: entry.availableDelta,
          pendingAfter: entry.pendingAfter,
          availableAfter: entry.availableAfter,
          ...sourceColumns(entry),
          sourceStep: entry.sourceStep,
          redemptionId: entry.redemptionId,
          awardId: entry.awardId,
          correctionId: entry.correctionId,
          ...(entry.purchase === null
            ? {}
            : {
                orderId: entry.purchase.orderId,
                sellerOrderId: entry.purchase.sellerOrderId,
                ...givenAtColumns(entry.purchase),
              }),
          recordedAt: toDate(now),
        })),
      });
    }
    await tx.loyaltyAccount.updateMany({
      where: { marketId: market.marketId, accountId: account.accountId },
      data: {
        pending: account.pending,
        available: account.available,
        lastSeq: account.lastSeq,
        closedAt: dateOrNull(account.closedAt),
        activeAt: toDate(account.activeAt),
        endsAt: dateOrNull(account.endsAt),
        endedPoints: account.ended?.points ?? 0n,
        endedAt: dateOrNull(account.ended?.at ?? null),
      },
    });
  }

  async addParts(market: MarketContext, parts: readonly OrderPoints[]) {
    await this.prisma.tx(market).loyaltyOrderPoints.createMany({
      data: parts.map((part) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerOrderId: part.sellerOrderId,
        orderId: part.orderId,
        accountId: part.accountId,
        currency: part.currency,
        goodsMinor: part.goods,
        given: part.given,
        ...givenAtColumns(part),
        placedAt: toDate(part.placedAt),
        sellerId: part.shop?.sellerId ?? null,
        month: part.shop && dayColumn(part.shop.month),
        ...movedColumns(part),
      })),
    });
  }

  async holders(market: MarketContext, after: Id<'Account'> | null, limit: number) {
    const rows = await this.prisma.tx(market).loyaltyAccount.findMany({
      where: {
        marketId: market.marketId,
        closedAt: null,
        OR: [{ pending: { gt: 0 } }, { available: { gt: 0 } }],
        ...(after === null ? {} : { accountId: { gt: after } }),
      },
      orderBy: { accountId: 'asc' },
      take: limit,
      select: { accountId: true },
    });
    return rows.map(({ accountId }) => accountId as Id<'Account'>);
  }

  async mayEnd(
    market: MarketContext,
    activeBefore: Temporal.Instant | null,
    after: Id<'Account'> | null,
    limit: number,
  ) {
    const before = activeBefore && { lt: toDate(activeBefore) };
    const rows = await this.prisma.tx(market).loyaltyAccount.findMany({
      where: {
        marketId: market.marketId,
        closedAt: null,
        ...(after === null ? {} : { accountId: { gt: after } }),
        OR: [
          { endsAt: { not: null } },
          ...(before === null
            ? []
            : [
                {
                  available: { gt: 0 },
                  pending: 0,
                  OR: [{ activeAt: before }, { activeAt: null, createdAt: before }],
                },
              ]),
        ],
      },
      orderBy: { accountId: 'asc' },
      take: limit,
    });
    return rows.map(accountOf);
  }

  async partsOf(
    market: MarketContext,
    accountId: Id<'Account'>,
    { orderId, month }: { readonly orderId: Id<'Order'> | null; readonly month: string | null },
  ) {
    const rows = await this.prisma.tx(market).loyaltyOrderPoints.findMany({
      where: {
        marketId: market.marketId,
        accountId,
        OR: [
          ...(orderId === null ? [] : [{ orderId }]),
          ...(month === null ? [] : [{ month: dayColumn(month) }]),
        ],
      },
    });
    return rows.map(partOf);
  }

  async endedAmong(market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    if (sellerOrderIds.length === 0) return [];
    const rows = await this.prisma.tx(market).loyaltyOrderPoints.findMany({
      where: {
        marketId: market.marketId,
        sellerOrderId: { in: [...sellerOrderIds] },
      },
      select: { sellerOrderId: true, given: true, reversed: true },
    });
    // Not by the state: a part that was final stays so when its points are taken back.
    return rows
      .filter(({ given, reversed }) => reversed >= given)
      .map(({ sellerOrderId }) => sellerOrderId as Id<'SellerOrder'>);
  }

  async findPart(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const row = await this.prisma.tx(market).loyaltyOrderPoints.findFirst({
      where: { marketId: market.marketId, sellerOrderId },
    });
    return row === null ? null : partOf(row);
  }

  async dueParts(
    market: MarketContext,
    now: Temporal.Instant,
    after: DuePart | null,
    limit: number,
  ) {
    const rows = await this.prisma.tx(market).loyaltyOrderPoints.findMany({
      where: {
        marketId: market.marketId,
        state: 'WAITING',
        checkAt: { lte: toDate(now) },
        ...(after === null
          ? {}
          : {
              OR: [
                { checkAt: { gt: toDate(after.checkAt) } },
                {
                  checkAt: toDate(after.checkAt),
                  sellerOrderId: { gt: after.sellerOrderId },
                },
              ],
            }),
      },
      orderBy: [{ checkAt: 'asc' }, { sellerOrderId: 'asc' }],
      take: limit,
      select: { sellerOrderId: true, checkAt: true },
    });
    return rows.map((row) => ({
      sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
      checkAt: toInstant(row.checkAt!),
    }));
  }

  async finalAmong(market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    if (sellerOrderIds.length === 0) return [];
    const rows = await this.prisma.tx(market).loyaltyOrderPoints.findMany({
      where: {
        marketId: market.marketId,
        sellerOrderId: { in: [...sellerOrderIds] },
        state: 'FINAL',
      },
      select: { sellerOrderId: true },
    });
    return rows.map((row) => row.sellerOrderId as Id<'SellerOrder'>);
  }

  async undecidedAmong(market: MarketContext, orderIds: readonly Id<'Order'>[]) {
    if (orderIds.length === 0) return [];
    const rows = await this.prisma.tx(market).loyaltyOrderDecision.findMany({
      where: { marketId: market.marketId, orderId: { in: [...orderIds] } },
      select: { orderId: true },
    });
    const decided = new Set(rows.map((row) => row.orderId));
    return orderIds.filter((orderId) => !decided.has(orderId));
  }

  async savePart(market: MarketContext, part: OrderPoints) {
    await this.prisma.tx(market).loyaltyOrderPoints.updateMany({
      where: { marketId: market.marketId, sellerOrderId: part.sellerOrderId },
      data: movedColumns(part),
    });
  }

  async endWaitingParts(market: MarketContext, accountId: Id<'Account'>, now: Temporal.Instant) {
    const ended = await this.prisma.tx(market).loyaltyOrderPoints.updateMany({
      where: { marketId: market.marketId, accountId, state: 'WAITING' },
      data: { state: 'ENDED', checkAt: null, settledAt: toDate(now) },
    });
    return ended.count;
  }
}

const movedColumns = (part: OrderPoints) => ({
  reversed: part.reversed,
  state: part.state,
  checkAt: dateOrNull(part.checkAt),
  settledAt: dateOrNull(part.settledAt),
});
