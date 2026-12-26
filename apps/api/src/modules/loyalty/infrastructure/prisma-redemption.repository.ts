import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  DueRedemption,
  RedemptionRepository,
  RedemptionSwitch,
} from '../application/ports/redemption.repository';
import type { Redemption, RedemptionRefusal, RedemptionState } from '../domain/redemption';
import { benefitJson, parseBenefit, type Reward } from '../domain/rewards';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const instantOrNull = (date: Date | null) => (date === null ? null : toInstant(date));
const dateOrNull = (instant: Temporal.Instant | null) =>
  instant === null ? null : toDate(instant);

function redemptionOf(row: Prisma.LoyaltyRedemptionGetPayload<object>): Redemption {
  const benefit = parseBenefit(row.benefit);
  if (benefit === null)
    throw new Error(`loyalty: the reward of redemption ${row.id} is unreadable`);
  return {
    id: row.id as Redemption['id'],
    accountId: row.accountId as Id<'Account'>,
    requestKey: row.requestKey,
    programVersion: row.programVersion,
    rewardId: row.rewardId as Reward['id'],
    points: row.points,
    currency: row.currency,
    benefit,
    state: row.state as RedemptionState,
    attempts: row.attempts,
    sentAt: instantOrNull(row.sentAt),
    checkAt: instantOrNull(row.checkAt),
    madeId: row.madeId,
    refusal: row.refusal as RedemptionRefusal | null,
    createdAt: toInstant(row.createdAt),
    settledAt: instantOrNull(row.settledAt),
  };
}

const movedColumns = (one: Redemption) => ({
  state: one.state,
  attempts: one.attempts,
  sentAt: dateOrNull(one.sentAt),
  checkAt: dateOrNull(one.checkAt),
  madeId: one.madeId,
  refusal: one.refusal,
  settledAt: dateOrNull(one.settledAt),
});

/** {@link RedemptionRepository} on the `loyalty` tables, scoped by `marketId` in every `where`. */
export class PrismaRedemptionRepository implements RedemptionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async find(market: MarketContext, id: Redemption['id']) {
    const row = await this.prisma.tx(market).loyaltyRedemption.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row && redemptionOf(row);
  }

  async findByKey(market: MarketContext, accountId: Id<'Account'>, requestKey: string) {
    const row = await this.prisma.tx(market).loyaltyRedemption.findFirst({
      where: { marketId: market.marketId, accountId, requestKey },
    });
    return row && redemptionOf(row);
  }

  async newest(market: MarketContext, accountId: Id<'Account'>, limit: number) {
    const rows = await this.prisma.tx(market).loyaltyRedemption.findMany({
      where: { marketId: market.marketId, accountId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(redemptionOf);
  }

  async takenSince(market: MarketContext, accountId: Id<'Account'>, since: Temporal.Instant) {
    const rows = await this.prisma.tx(market).loyaltyRedemption.findMany({
      where: { marketId: market.marketId, accountId, createdAt: { gte: toDate(since) } },
      select: { rewardId: true, state: true, createdAt: true },
    });
    return rows.map((row) => ({
      rewardId: row.rewardId as Reward['id'],
      state: row.state as RedemptionState,
      createdAt: toInstant(row.createdAt),
    }));
  }

  async add(market: MarketContext, one: Redemption) {
    await this.prisma.tx(market).loyaltyRedemption.createMany({
      data: [
        {
          id: one.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          accountId: one.accountId,
          requestKey: one.requestKey,
          programVersion: one.programVersion,
          rewardId: one.rewardId,
          kind: one.benefit.kind,
          points: one.points,
          currency: one.currency,
          benefit: benefitJson(one.benefit),
          createdAt: toDate(one.createdAt),
          ...movedColumns(one),
        },
      ],
    });
  }

  async save(market: MarketContext, one: Redemption) {
    await this.prisma.tx(market).loyaltyRedemption.updateMany({
      where: { marketId: market.marketId, id: one.id },
      data: movedColumns(one),
    });
  }

  async due(
    market: MarketContext,
    now: Temporal.Instant,
    after: DueRedemption | null,
    limit: number,
  ) {
    const rows = await this.prisma.tx(market).loyaltyRedemption.findMany({
      where: {
        marketId: market.marketId,
        state: 'HELD',
        checkAt: { lte: toDate(now) },
        ...(after === null
          ? {}
          : {
              OR: [
                { checkAt: { gt: toDate(after.checkAt) } },
                { checkAt: toDate(after.checkAt), id: { gt: after.id } },
              ],
            }),
      },
      orderBy: [{ checkAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true, checkAt: true },
    });
    return rows.map((row) => ({
      id: row.id as Redemption['id'],
      checkAt: toInstant(row.checkAt!),
    }));
  }

  async endHeld(market: MarketContext, accountId: Id<'Account'>, now: Temporal.Instant) {
    await this.prisma.tx(market).loyaltyRedemption.updateMany({
      where: { marketId: market.marketId, accountId, state: 'HELD' },
      data: { state: 'ENDED', checkAt: null, settledAt: toDate(now) },
    });
  }

  async switchState(market: MarketContext): Promise<RedemptionSwitch> {
    const row = await this.prisma.tx(market).loyaltyRedemptionSwitch.findFirst({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
      select: { version: true, on: true },
    });
    return row ?? { version: 0, on: true };
  }

  async setSwitch(
    market: MarketContext,
    { version, on }: RedemptionSwitch,
    by: Id<'Account'>,
    at: Temporal.Instant,
  ) {
    const inserted = await this.prisma.tx(market).loyaltyRedemptionSwitch.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          version,
          on,
          setAt: toDate(at),
          setByAccountId: by,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }
}
