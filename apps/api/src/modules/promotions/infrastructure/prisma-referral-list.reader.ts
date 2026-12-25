import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ReferralListFilter,
  ReferralListReader,
  ReferralListWindow,
} from '../application/ports/referral-list.reader';
import type { ReferralRecord } from '../domain/credit';
import { referralOf } from './prisma-referral.repository';

type Where = Prisma.PromotionsReferralWhereInput;

const statusWhere = (status: ReferralListFilter['status'], now: Date): Where => {
  if (status === 'PENDING') return { status, expiresAt: { gt: now } };
  if (status !== 'EXPIRED') return status === null ? {} : { status };
  return { OR: [{ status }, { status: 'PENDING', expiresAt: { lte: now } }] };
};

const eitherSide = (id: string): Where[] => [{ referrerAccountId: id }, { refereeAccountId: id }];

function whereOf(market: MarketContext, filter: ReferralListFilter, now: Temporal.Instant): Where {
  const { search, ids, holdReasons, rejectReasons, customerAccountId } = filter;
  const all: Where[] = [statusWhere(filter.status, new Date(now.epochMilliseconds))];
  if (ids !== null) all.push({ id: { in: [...ids] } });
  if (search !== null) {
    all.push({
      OR: [
        { id: search.id },
        { qualifyingOrderId: search.id },
        ...(search.accounts ? eitherSide(search.id) : []),
      ],
    });
  }
  if (holdReasons.length > 0) {
    // `heldAt` says the same again, so that the partial index can be used.
    all.push({ heldAt: { not: null }, holdReasons: { hasSome: [...holdReasons] } });
  }
  if (rejectReasons.length > 0) all.push({ rejectReason: { in: [...rejectReasons] } });
  if (customerAccountId !== null) all.push({ OR: eitherSide(customerAccountId) });
  return { marketId: market.marketId, AND: all };
}

/** {@link ReferralListReader} on `promotions.referrals`, scoped by `marketId`. */
export class PrismaReferralListReader implements ReferralListReader {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    market: MarketContext,
    filter: ReferralListFilter,
    { sort, descending, offset, limit }: ReferralListWindow,
    now: Temporal.Instant,
  ): Promise<readonly ReferralRecord[]> {
    const direction = descending ? 'desc' : 'asc';
    const rows = await this.prisma.tx(market).promotionsReferral.findMany({
      where: whereOf(market, filter, now),
      orderBy: [
        ...(sort === 'HELD' ? [{ heldAt: { sort: direction, nulls: 'last' } } as const] : []),
        { id: direction },
      ],
      skip: offset,
      take: limit,
    });
    return rows.map(referralOf);
  }

  count(market: MarketContext, filter: ReferralListFilter, now: Temporal.Instant): Promise<number> {
    return this.prisma.tx(market).promotionsReferral.count({ where: whereOf(market, filter, now) });
  }
}
