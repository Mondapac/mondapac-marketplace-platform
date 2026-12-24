import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  MemberMovesRepository,
  MoveItem,
  MoveRecord,
} from '../application/ports/member-moves.repository';
import type { MemberId } from '../application/ports/members.repository';
import { toDate, toInstant } from './prisma-members.repository';

/** A DATE column has no zone: the day at midnight UTC. */
const dateOf = (day: Temporal.PlainDate): Date => new Date(`${day.toString()}T00:00:00Z`);

const moveOf = (row: Prisma.MembershipsMemberMoveGetPayload<object>): MoveRecord => ({
  id: row.id as Id<'MembershipMove'>,
  programId: row.programId as Id<'MembershipProgram'>,
  planId: row.planId as Id<'MembershipPlan'>,
  endsAt: toInstant(row.endsAt),
  reason: row.reason,
  members: row.members,
  movedAt: toInstant(row.movedAt),
  movedBy: row.movedByAccountId as Id<'Account'>,
  requestId: row.systemRequestId as Id<'SystemRequest'> | null,
  undone:
    row.undoneAt === null || row.undoneByAccountId === null
      ? null
      : { at: toInstant(row.undoneAt), by: row.undoneByAccountId as Id<'Account'> },
});

/** {@link MemberMovesRepository}, scoped by `marketId` in every `where`. */
export class PrismaMemberMovesRepository implements MemberMovesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async usedOn(market: MarketContext, admin: Id<'Account'>, day: Temporal.PlainDate) {
    const row = await this.prisma.tx(market).membershipsGrantDay.findFirst({
      where: { marketId: market.marketId, adminAccountId: admin, day: dateOf(day) },
    });
    return row?.members ?? 0;
  }

  async take(
    market: MarketContext,
    admin: Id<'Account'>,
    day: Temporal.PlainDate,
    members: number,
    limit: number,
  ) {
    if (members > limit) return false;
    const tx = this.prisma.tx(market);
    const key = { marketId: market.marketId, adminAccountId: admin, day: dateOf(day) };
    await tx.membershipsGrantDay.createMany({
      data: [{ ...key, tenantId: market.tenantId, members: 0 }],
      skipDuplicates: true,
    });
    // One statement: it waits for another request's row lock and then reads what that one left.
    const taken = await tx.membershipsGrantDay.updateMany({
      where: { ...key, members: { lte: limit - members } },
      data: { members: { increment: members } },
    });
    return taken.count === 1;
  }

  async add(market: MarketContext, move: MoveRecord, items: readonly MoveItem[]) {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    await tx.membershipsMemberMove.create({
      data: {
        ...scope,
        id: move.id,
        programId: move.programId,
        planId: move.planId,
        endsAt: toDate(move.endsAt),
        reason: move.reason,
        members: move.members,
        movedAt: toDate(move.movedAt),
        movedByAccountId: move.movedBy,
        systemRequestId: move.requestId,
      },
    });
    await tx.membershipsMemberMoveItem.createMany({
      data: items.map((item) => ({ ...scope, moveId: move.id, ...item })),
    });
  }

  async find(market: MarketContext, id: Id<'MembershipMove'>) {
    const row = await this.prisma.tx(market).membershipsMemberMove.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : moveOf(row);
  }

  async items(market: MarketContext, id: Id<'MembershipMove'>) {
    const rows = await this.prisma.tx(market).membershipsMemberMoveItem.findMany({
      where: { marketId: market.marketId, moveId: id },
      orderBy: { memberId: 'asc' },
    });
    return rows.map((row): MoveItem => ({
      memberId: row.memberId as MemberId,
      sourceId: row.sourceId as Id<'MembershipSource'>,
      replacedSourceId: row.replacedSourceId as Id<'MembershipSource'> | null,
    }));
  }

  async recent(market: MarketContext, limit: number) {
    const rows = await this.prisma.tx(market).membershipsMemberMove.findMany({
      where: { marketId: market.marketId },
      orderBy: [{ movedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(moveOf);
  }

  async markUndone(
    market: MarketContext,
    id: Id<'MembershipMove'>,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ) {
    const undone = await this.prisma.tx(market).membershipsMemberMove.updateMany({
      where: { marketId: market.marketId, id, undoneAt: null },
      data: { undoneAt: toDate(at), undoneByAccountId: by },
    });
    return undone.count === 1;
  }
}
