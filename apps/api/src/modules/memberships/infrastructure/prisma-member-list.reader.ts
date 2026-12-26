import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { MemberListReader, PlanCount } from '../application/ports/member-list.reader';
import type { MemberKey } from '../application/ports/members.repository';
import type { MemberListFilter, MemberSort } from '../domain/member-list';
import { memberOf, toDate } from './prisma-members.repository';

type Where = Prisma.MembershipsMemberWhereInput;

/** The WHERE of a filter; every branch keeps the Market's own rows only. */
function where({ marketId }: MarketContext, filter: MemberListFilter): Where {
  const { audience, programId, planId, source, paused, memberIds } = filter;
  const { untilFrom, untilTo, minSpend, maxSpend, minOrders } = filter;
  return {
    marketId,
    ...(audience === null ? {} : { program: { marketId, audience } }),
    ...(programId === null ? {} : { programId }),
    ...(planId === null ? {} : { planId }),
    ...(source === null ? {} : { sourceKind: source === 'none' ? null : source }),
    ...(paused === null ? {} : { pausedAt: paused ? { not: null } : null }),
    ...(memberIds === null ? {} : { memberId: { in: [...memberIds] } }),
    ...(untilFrom === null && untilTo === null
      ? {}
      : {
          until: {
            ...(untilFrom === null ? {} : { gte: toDate(untilFrom) }),
            ...(untilTo === null ? {} : { lt: toDate(untilTo) }),
          },
        }),
    ...(minSpend === null && maxSpend === null
      ? {}
      : {
          spendMinor: {
            ...(minSpend === null ? {} : { gte: minSpend }),
            ...(maxSpend === null ? {} : { lte: maxSpend }),
          },
        }),
    ...(minOrders === null ? {} : { spendOrders: { gte: minOrders } }),
  };
}

const COLUMN = {
  since: 'planSince',
  until: 'until',
  spend: 'spendMinor',
  orders: 'spendOrders',
} as const;

/** The parameters of one statement are limited. */
const IDS_AT_ONCE = 5_000;

/** {@link MemberListReader} on `memberships.members`. Read-only. */
export class PrismaMemberListReader implements MemberListReader {
  constructor(private readonly prisma: PrismaService) {}

  async page(
    market: MarketContext,
    filter: MemberListFilter,
    { key, direction }: MemberSort,
    { offset, limit }: { readonly offset: number; readonly limit: number },
  ) {
    const rows = await this.prisma.tx(market).membershipsMember.findMany({
      where: where(market, filter),
      orderBy: [
        // A member without the value comes last either way.
        { [COLUMN[key]]: { sort: direction, nulls: 'last' } },
        { memberId: direction },
        { programId: direction },
      ],
      skip: offset,
      take: limit,
    });
    return rows.map(memberOf);
  }

  count(market: MarketContext, filter: MemberListFilter) {
    return this.prisma.tx(market).membershipsMember.count({ where: where(market, filter) });
  }

  async byKeys(market: MarketContext, keys: readonly MemberKey[]) {
    if (keys.length === 0) return [];
    const rows = await this.prisma.tx(market).membershipsMember.findMany({
      where: { marketId: market.marketId, memberId: { in: keys.map((key) => key.memberId) } },
    });
    const asked = new Set(keys.map((key) => `${key.programId}|${key.memberId}`));
    return rows.filter((row) => asked.has(`${row.programId}|${row.memberId}`)).map(memberOf);
  }

  async planCounts(market: MarketContext) {
    const groups = await this.prisma.tx(market).membershipsMember.groupBy({
      by: ['programId', 'planId', 'sourceKind'],
      where: { marketId: market.marketId },
      _count: { _all: true },
    });
    return groups.map((group): PlanCount => ({
      programId: group.programId as Id<'MembershipProgram'>,
      planId: group.planId as Id<'MembershipPlan'> | null,
      kind: group.sourceKind as PlanCount['kind'],
      members: group._count._all,
    }));
  }

  async onPlans(market: MarketContext, memberIds: readonly string[]) {
    const counts = new Map<string, number>();
    for (let from = 0; from < memberIds.length; from += IDS_AT_ONCE) {
      const groups = await this.prisma.tx(market).membershipsMember.groupBy({
        by: ['planId'],
        where: {
          marketId: market.marketId,
          planId: { not: null },
          memberId: { in: memberIds.slice(from, from + IDS_AT_ONCE) },
        },
        _count: { _all: true },
      });
      for (const { planId, _count } of groups) {
        if (planId !== null) counts.set(planId, (counts.get(planId) ?? 0) + _count._all);
      }
    }
    return counts;
  }
}
