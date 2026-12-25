import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  MemberId,
  MemberKey,
  MemberRecord,
  MembersRepository,
  MemberState,
  PlanChangeRecord,
  SourceRecord,
} from '../application/ports/members.repository';
import type { EndReason, SourceKind } from '../domain/evaluation/decide-membership';

export const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const dateOrNull = (instant: Temporal.Instant | null) =>
  instant === null ? null : toDate(instant);
export const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const instantOrNull = (date: Date | null) => (date === null ? null : toInstant(date));

export const memberOf = (row: Prisma.MembershipsMemberGetPayload<object>): MemberRecord => ({
  memberId: row.memberId as MemberId,
  programId: row.programId as Id<'MembershipProgram'>,
  plan:
    row.planId === null || row.sourceKind === null || row.planSince === null
      ? null
      : {
          id: row.planId as Id<'MembershipPlan'>,
          kind: row.sourceKind as SourceKind | 'default',
          since: toInstant(row.planSince),
          until: instantOrNull(row.until),
        },
  pause:
    row.pausedAt === null || row.pausedByAccountId === null || row.pauseReason === null
      ? null
      : {
          at: toInstant(row.pausedAt),
          by: row.pausedByAccountId as Id<'Account'>,
          reason: row.pauseReason,
        },
  activity:
    row.spendMinor === null || row.spendOrders === null || row.spendDays === null
      ? null
      : { days: row.spendDays, spendMinor: row.spendMinor, orders: row.spendOrders },
  reviewAt: instantOrNull(row.reviewAt),
  evaluatedAt: toInstant(row.evaluatedAt),
  version: row.version,
});

const sourceOf = (row: Prisma.MembershipsMemberSourceGetPayload<object>): SourceRecord => ({
  id: row.id as Id<'MembershipSource'>,
  memberId: row.memberId as MemberId,
  programId: row.programId as Id<'MembershipProgram'>,
  planId: row.planId as Id<'MembershipPlan'>,
  planVersionId: row.planVersionId as Id<'MembershipPlanVersion'> | null,
  kind: row.kind as SourceKind,
  startsAt: toInstant(row.startsAt),
  endsAt: instantOrNull(row.endsAt),
  reason: row.reason,
  createdAt: toInstant(row.createdAt),
  createdBy: row.createdByAccountId as Id<'Account'> | null,
  ...(row.redemptionId === null
    ? {}
    : {
        points: {
          redemptionId: row.redemptionId as Id<'LoyaltyRedemption'>,
          freeDeliveriesPerMonth: row.freeDeliveries,
        },
      }),
});

/** {@link MembersRepository} on the `memberships` schema, scoped by `marketId` in every `where`. */
export class PrismaMembersRepository implements MembersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async state(market: MarketContext, { programId, memberId }: MemberKey): Promise<MemberState> {
    const [state] = await this.states(market, programId, [memberId]);
    return state!;
  }

  async states(
    market: MarketContext,
    programId: Id<'MembershipProgram'>,
    memberIds: readonly MemberId[],
  ): Promise<readonly MemberState[]> {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, memberId: { in: [...memberIds] }, programId };
    // The members first: a write between the two reads is then seen by the version check of `save`.
    const members = new Map(
      (await tx.membershipsMember.findMany({ where })).map((row) => [row.memberId, memberOf(row)]),
    );
    const sources = (
      await tx.membershipsMemberSource.findMany({
        where: { ...where, endedAt: null },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      })
    ).map(sourceOf);
    return memberIds.map((memberId) => ({
      memberId,
      member: members.get(memberId) ?? null,
      sources: sources.filter((source) => source.memberId === memberId),
    }));
  }

  async sourcesBegunBy(market: MarketContext, key: MemberKey, at: Temporal.Instant) {
    const rows = await this.prisma.tx(market).membershipsMemberSource.findMany({
      where: {
        marketId: market.marketId,
        memberId: key.memberId,
        programId: key.programId,
        startsAt: { lte: toDate(at) },
      },
    });
    return rows.map((row) => ({ ...sourceOf(row), endedAt: instantOrNull(row.endedAt) }));
  }

  async sourcesById(market: MarketContext, ids: readonly Id<'MembershipSource'>[]) {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).membershipsMemberSource.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
    });
    return rows.map(sourceOf);
  }

  async sourceOfRedemption(market: MarketContext, redemptionId: Id<'LoyaltyRedemption'>) {
    const row = await this.prisma.tx(market).membershipsMemberSource.findFirst({
      where: { marketId: market.marketId, redemptionId },
    });
    return row === null ? null : sourceOf(row);
  }

  async changesOf(market: MarketContext, memberId: MemberId, limit: number) {
    const rows = await this.prisma.tx(market).membershipsMemberChange.findMany({
      where: { marketId: market.marketId, memberId },
      orderBy: [{ changedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map((row): PlanChangeRecord => ({
      id: row.id as Id<'MembershipChange'>,
      memberId: row.memberId as MemberId,
      programId: row.programId as Id<'MembershipProgram'>,
      from: row.fromPlanId as Id<'MembershipPlan'> | null,
      to: row.toPlanId as Id<'MembershipPlan'> | null,
      kind: row.sourceKind as PlanChangeRecord['kind'],
      at: toInstant(row.changedAt),
      by: row.byAccountId as Id<'Account'> | null,
    }));
  }

  async save(
    market: MarketContext,
    record: MemberRecord,
    expected: number | null,
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const key = {
      marketId: market.marketId,
      memberId: record.memberId,
      programId: record.programId,
    };
    const data = {
      planId: record.plan?.id ?? null,
      sourceKind: record.plan?.kind ?? null,
      planSince: dateOrNull(record.plan?.since ?? null),
      until: dateOrNull(record.plan?.until ?? null),
      pausedAt: dateOrNull(record.pause?.at ?? null),
      pausedByAccountId: record.pause?.by ?? null,
      pauseReason: record.pause?.reason ?? null,
      spendMinor: record.activity?.spendMinor ?? null,
      spendOrders: record.activity?.orders ?? null,
      spendDays: record.activity?.days ?? null,
      reviewAt: dateOrNull(record.reviewAt),
      evaluatedAt: toDate(record.evaluatedAt),
      version: record.version,
    };
    const written =
      expected === null
        ? await tx.membershipsMember.createMany({
            data: [{ ...key, tenantId: market.tenantId, ...data }],
            skipDuplicates: true,
          })
        : await tx.membershipsMember.updateMany({ where: { ...key, version: expected }, data });
    return written.count === 1;
  }

  async addSource(market: MarketContext, record: SourceRecord): Promise<void> {
    await this.prisma.tx(market).membershipsMemberSource.create({
      data: {
        id: record.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        programId: record.programId,
        memberId: record.memberId,
        planId: record.planId,
        planVersionId: record.planVersionId,
        kind: record.kind,
        startsAt: toDate(record.startsAt),
        endsAt: dateOrNull(record.endsAt),
        reason: record.reason,
        createdAt: toDate(record.createdAt),
        createdByAccountId: record.createdBy,
        redemptionId: record.points?.redemptionId ?? null,
        freeDeliveries: record.points?.freeDeliveriesPerMonth ?? null,
      },
    });
  }

  async endSource(
    market: MarketContext,
    id: Id<'MembershipSource'>,
    at: Temporal.Instant,
    reason: EndReason,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).membershipsMemberSource.updateMany({
      where: { marketId: market.marketId, id, endedAt: null },
      data: { endedAt: toDate(at), endedReason: reason },
    });
    return updated.count === 1;
  }

  async addChange(market: MarketContext, record: PlanChangeRecord): Promise<void> {
    await this.prisma.tx(market).membershipsMemberChange.create({
      data: {
        id: record.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        programId: record.programId,
        memberId: record.memberId,
        fromPlanId: record.from,
        toPlanId: record.to,
        sourceKind: record.kind,
        changedAt: toDate(record.at),
        byAccountId: record.by,
      },
    });
  }

  async lastChange(
    market: MarketContext,
    { programId, memberId }: MemberKey,
  ): Promise<PlanChangeRecord | null> {
    const row = await this.prisma.tx(market).membershipsMemberChange.findFirst({
      where: { marketId: market.marketId, memberId, programId },
      orderBy: [{ changedAt: 'desc' }, { id: 'desc' }],
    });
    return row === null
      ? null
      : {
          id: row.id as Id<'MembershipChange'>,
          memberId: row.memberId as MemberId,
          programId: row.programId as Id<'MembershipProgram'>,
          from: row.fromPlanId as Id<'MembershipPlan'> | null,
          to: row.toPlanId as Id<'MembershipPlan'> | null,
          kind: row.sourceKind as SourceKind | 'default' | null,
          at: toInstant(row.changedAt),
          by: row.byAccountId as Id<'Account'> | null,
        };
  }

  async due(
    market: MarketContext,
    now: Temporal.Instant,
    staleBefore: Temporal.Instant,
    after: MemberKey | null,
    limit: number,
  ): Promise<readonly MemberKey[]> {
    const rows = await this.prisma.tx(market).membershipsMember.findMany({
      where: {
        marketId: market.marketId,
        AND: [
          {
            OR: [
              { reviewAt: { lte: toDate(now) } },
              {
                evaluatedAt: { lt: toDate(staleBefore) },
                program: { marketId: market.marketId, status: 'on' },
              },
            ],
          },
          ...(after === null
            ? []
            : [
                {
                  OR: [
                    { memberId: { gt: after.memberId } },
                    { memberId: after.memberId, programId: { gt: after.programId } },
                  ],
                },
              ]),
        ],
      },
      select: { memberId: true, programId: true },
      orderBy: [{ memberId: 'asc' }, { programId: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      memberId: row.memberId as MemberId,
      programId: row.programId as Id<'MembershipProgram'>,
    }));
  }

  async onPlan(market: MarketContext, planId: Id<'MembershipPlan'>) {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, planId };
    const members = await tx.membershipsMember.count({ where });
    const held = await tx.membershipsMemberSource.findMany({
      where: { ...where, endedAt: null, planVersionId: { not: null } },
      distinct: ['planVersionId'],
      select: { planVersionId: true },
    });
    return {
      members,
      versionIds: held.flatMap((row) => (row.planVersionId as Id<'MembershipPlanVersion'>) ?? []),
    };
  }

  async removeAllOf(market: MarketContext, memberId: MemberId): Promise<number> {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, memberId };
    // The member rows first: an evaluation at work then waits, and finds its version gone.
    const members = await tx.membershipsMember.deleteMany({ where });
    const sources = await tx.membershipsMemberSource.deleteMany({ where });
    const changes = await tx.membershipsMemberChange.deleteMany({ where });
    const moves = await tx.membershipsMemberMoveItem.deleteMany({ where });
    return members.count + sources.count + changes.count + moves.count;
  }
}
