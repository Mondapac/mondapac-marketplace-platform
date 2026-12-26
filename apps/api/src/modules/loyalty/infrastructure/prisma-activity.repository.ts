import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ActivityRepository } from '../application/ports/activity.repository';
import type { ActivityAward, ActivityKind, AwardState } from '../domain/activities';
import { dayColumn, dayOf } from './day-column';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const awardOf = (row: Prisma.LoyaltyActivityAwardGetPayload<object>): ActivityAward => ({
  id: row.id as Id<'LoyaltyActivityAward'>,
  accountId: row.accountId as Id<'Account'>,
  kind: row.kind as ActivityKind,
  subject: row.subject,
  month: dayOf(row.month),
  points: row.points,
  programVersion: row.programVersion,
  orderId: row.orderId as Id<'Order'>,
  sellerOrderId: row.sellerOrderId as Id<'SellerOrder'> | null,
  shops: row.shops,
  state: row.state as AwardState,
  createdAt: toInstant(row.createdAt),
  settledAt: row.settledAt && toInstant(row.settledAt),
});

const LIVE = { not: 'ENDED' };

/** {@link ActivityRepository} on the `loyalty` tables, scoped by `marketId` in every `where`. */
export class PrismaActivityRepository implements ActivityRepository {
  constructor(private readonly prisma: PrismaService) {}

  async live(
    market: MarketContext,
    accountId: Id<'Account'>,
    month: string,
    subjects: readonly string[],
  ) {
    const rows = await this.prisma.tx(market).loyaltyActivityAward.findMany({
      where: {
        marketId: market.marketId,
        accountId,
        state: LIVE,
        OR: [{ month: dayColumn(month) }, { subject: { in: [...subjects] } }],
      },
    });
    return rows.map(awardOf);
  }

  async restingOn(
    market: MarketContext,
    accountId: Id<'Account'>,
    orderId: Id<'Order'>,
    month: string | null,
  ) {
    const rows = await this.prisma.tx(market).loyaltyActivityAward.findMany({
      where: {
        marketId: market.marketId,
        accountId,
        state: LIVE,
        OR: [
          { orderId },
          ...(month === null ? [] : [{ shops: { not: null }, month: dayColumn(month) }]),
        ],
      },
      orderBy: { id: 'asc' },
    });
    return rows.map(awardOf);
  }

  async add(market: MarketContext, awards: readonly ActivityAward[]) {
    await this.prisma.tx(market).loyaltyActivityAward.createMany({
      data: awards.map((award) => ({
        ...award,
        marketId: market.marketId,
        tenantId: market.tenantId,
        month: dayColumn(award.month),
        createdAt: toDate(award.createdAt),
        settledAt: award.settledAt && toDate(award.settledAt),
      })),
    });
  }

  async save(market: MarketContext, { id, state, settledAt }: ActivityAward) {
    await this.prisma.tx(market).loyaltyActivityAward.updateMany({
      where: { marketId: market.marketId, id },
      data: { state, settledAt: settledAt && toDate(settledAt) },
    });
  }

  async endWaiting(market: MarketContext, accountId: Id<'Account'>, now: Temporal.Instant) {
    const ended = await this.prisma.tx(market).loyaltyActivityAward.updateManyAndReturn({
      where: { marketId: market.marketId, accountId, state: 'WAITING' },
      data: { state: 'ENDED', settledAt: toDate(now) },
      select: { month: true, points: true },
    });
    return ended.map(({ month, points }) => ({ month: dayOf(month), points }));
  }

  async takeBudget(market: MarketContext, month: string, points: number, budget: number) {
    const tx = this.prisma.tx(market);
    const row = { marketId: market.marketId, month: dayColumn(month) };
    await tx.loyaltyActivityMonth.createMany({
      data: [{ ...row, tenantId: market.tenantId, given: 0n }],
      skipDuplicates: true,
    });
    // The condition is looked at again under the row's lock, so buyers at once never pass the budget.
    const taken = await tx.loyaltyActivityMonth.updateMany({
      where: { ...row, given: { lte: BigInt(budget - points) } },
      data: { given: { increment: BigInt(points) } },
    });
    return taken.count === 1;
  }

  async returnBudget(market: MarketContext, month: string, points: number) {
    await this.prisma.tx(market).loyaltyActivityMonth.updateMany({
      where: { marketId: market.marketId, month: dayColumn(month) },
      data: { given: { decrement: BigInt(points) } },
    });
  }

  async givenIn(market: MarketContext, month: string) {
    const row = await this.prisma.tx(market).loyaltyActivityMonth.findFirst({
      where: { marketId: market.marketId, month: dayColumn(month) },
      select: { given: true },
    });
    return Number(row?.given ?? 0n);
  }
}
