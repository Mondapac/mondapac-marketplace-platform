import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ActivityChangeRequestDecision,
  ActivityChangeRequestFilter,
  ActivityChangeRequestSort,
  SellerActivityChangeRequestRepository,
} from '../application/ports/seller-activity-change-request.repository';
import type {
  ActivityChangeRequestRecord,
  ActivityChangeRequestStatus,
} from '../domain/seller-activity-change-request';
import type {
  ActivityAssignment,
  StoredActivityAssignment,
} from '../domain/seller-business-activities';

/** The end of a prefix range on the "C" collated store name key. */
const PREFIX_END = '\u{10FFFF}';

const SELECT = {
  id: true,
  sellerId: true,
  status: true,
  version: true,
  beforeMainId: true,
  beforeExtraIds: true,
  requestedMainId: true,
  requestedExtraIds: true,
  note: true,
  requestedBy: true,
  requestedAt: true,
  decidedBy: true,
  decidedAt: true,
  decisionReason: true,
} as const satisfies Prisma.SellersSellerActivityChangeRequestSelect;

type Row = Prisma.SellersSellerActivityChangeRequestGetPayload<{ select: typeof SELECT }>;

const instantOf = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const sortedIds = (ids: readonly string[]): Id<'BusinessActivity'>[] =>
  [...ids].sort() as Id<'BusinessActivity'>[];

function recordOf(row: Row): ActivityChangeRequestRecord {
  return {
    id: row.id as Id<'SellerActivityChangeRequest'>,
    sellerId: row.sellerId as Id<'Seller'>,
    status: row.status as ActivityChangeRequestStatus,
    version: row.version,
    before: {
      mainActivityId: row.beforeMainId as Id<'BusinessActivity'> | null,
      extraActivityIds: sortedIds(row.beforeExtraIds),
    },
    requested: {
      mainActivityId: row.requestedMainId as Id<'BusinessActivity'>,
      extraActivityIds: sortedIds(row.requestedExtraIds),
    },
    note: row.note,
    requestedBy: row.requestedBy as Id<'Account'>,
    requestedAt: instantOf(row.requestedAt),
    decidedBy: row.decidedBy as Id<'Account'> | null,
    decidedAt: row.decidedAt === null ? null : instantOf(row.decidedAt),
    decisionReason: row.decisionReason,
  };
}

/** {@link SellerActivityChangeRequestRepository} on `sellers.seller_activity_change_requests`. */
export class PrismaSellerActivityChangeRequestRepository implements SellerActivityChangeRequestRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    market: MarketContext,
    entry: {
      readonly id: Id<'SellerActivityChangeRequest'>;
      readonly sellerId: Id<'Seller'>;
      readonly before: StoredActivityAssignment;
      readonly requested: ActivityAssignment;
      readonly note: string;
      readonly by: Id<'Account'>;
      readonly at: Temporal.Instant;
    },
  ): Promise<void> {
    await this.prisma.tx(market).sellersSellerActivityChangeRequest.create({
      data: {
        id: entry.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId: entry.sellerId,
        status: 'open',
        version: 1,
        beforeMainId: entry.before.mainActivityId,
        beforeExtraIds: [...entry.before.extraActivityIds],
        requestedMainId: entry.requested.mainActivityId,
        requestedExtraIds: [...entry.requested.extraActivityIds],
        note: entry.note,
        requestedBy: entry.by,
        requestedAt: new Date(entry.at.epochMilliseconds),
      },
      select: { id: true },
    });
  }

  async findById(
    market: MarketContext,
    id: Id<'SellerActivityChangeRequest'>,
  ): Promise<ActivityChangeRequestRecord | null> {
    const row = await this.prisma.tx(market).sellersSellerActivityChangeRequest.findFirst({
      where: { marketId: market.marketId, id },
      select: SELECT,
    });
    return row === null ? null : recordOf(row);
  }

  async findOpen(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<ActivityChangeRequestRecord | null> {
    const row = await this.prisma.tx(market).sellersSellerActivityChangeRequest.findFirst({
      where: { marketId: market.marketId, sellerId, status: 'open' },
      select: SELECT,
    });
    return row === null ? null : recordOf(row);
  }

  async latestOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly ActivityChangeRequestRecord[]> {
    const rows = await this.prisma.tx(market).sellersSellerActivityChangeRequest.findMany({
      where: { marketId: market.marketId, sellerId },
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: SELECT,
    });
    return rows.map(recordOf);
  }

  async countSince(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
  ): Promise<number> {
    return this.prisma.tx(market).sellersSellerActivityChangeRequest.count({
      where: {
        marketId: market.marketId,
        sellerId,
        requestedAt: { gte: new Date(since.epochMilliseconds) },
      },
    });
  }

  async decide(
    market: MarketContext,
    id: Id<'SellerActivityChangeRequest'>,
    version: number,
    decision: ActivityChangeRequestDecision,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).sellersSellerActivityChangeRequest.updateMany({
      where: { marketId: market.marketId, id, status: 'open', version },
      data: {
        status: decision.status,
        version: version + 1,
        decidedBy: decision.by,
        decidedAt: new Date(decision.at.epochMilliseconds),
        decisionReason: decision.reason,
      },
    });
    return count === 1;
  }

  async page(
    market: MarketContext,
    filter: ActivityChangeRequestFilter,
    sort: ActivityChangeRequestSort,
    offset: number,
    limit: number,
  ): Promise<readonly ActivityChangeRequestRecord[]> {
    const rows = await this.prisma.tx(market).sellersSellerActivityChangeRequest.findMany({
      where: this.#where(market, filter),
      orderBy: this.#order(sort),
      skip: offset,
      take: limit,
      select: SELECT,
    });
    return rows.map(recordOf);
  }

  async count(market: MarketContext, filter: ActivityChangeRequestFilter): Promise<number> {
    return this.prisma.tx(market).sellersSellerActivityChangeRequest.count({
      where: this.#where(market, filter),
    });
  }

  async ids(
    market: MarketContext,
    filter: ActivityChangeRequestFilter,
    sort: ActivityChangeRequestSort,
    limit: number,
  ): Promise<readonly Id<'SellerActivityChangeRequest'>[]> {
    const rows = await this.prisma.tx(market).sellersSellerActivityChangeRequest.findMany({
      where: this.#where(market, filter),
      orderBy: this.#order(sort),
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id as Id<'SellerActivityChangeRequest'>);
  }

  async byIds(
    market: MarketContext,
    ids: readonly Id<'SellerActivityChangeRequest'>[],
  ): Promise<readonly ActivityChangeRequestRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).sellersSellerActivityChangeRequest.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
      select: SELECT,
    });
    return rows.map(recordOf);
  }

  #where(
    market: MarketContext,
    filter: ActivityChangeRequestFilter,
  ): Prisma.SellersSellerActivityChangeRequestWhereInput {
    const and: Prisma.SellersSellerActivityChangeRequestWhereInput[] = [];
    if (filter.statuses !== null) and.push({ status: { in: [...filter.statuses] } });
    if (filter.sellerId !== null) and.push({ sellerId: filter.sellerId });
    if (filter.activityId !== null) {
      const id = filter.activityId;
      and.push({
        OR: [
          { requestedMainId: id },
          { requestedExtraIds: { has: id } },
          { beforeMainId: id },
          { beforeExtraIds: { has: id } },
        ],
      });
    }
    if (filter.from !== null || filter.to !== null) {
      and.push({
        requestedAt: {
          ...(filter.from === null ? {} : { gte: new Date(filter.from.epochMilliseconds) }),
          ...(filter.to === null ? {} : { lt: new Date(filter.to.epochMilliseconds) }),
        },
      });
    }
    if (filter.storeNameKey !== null) {
      and.push({
        sellerFile: {
          storeNameKey: { gte: filter.storeNameKey, lt: filter.storeNameKey + PREFIX_END },
        },
      });
    }
    return { marketId: market.marketId, ...(and.length === 0 ? {} : { AND: and }) };
  }

  #order(
    sort: ActivityChangeRequestSort,
  ): Prisma.SellersSellerActivityChangeRequestOrderByWithRelationInput[] {
    const { direction } = sort;
    if (sort.key === 'decided') {
      return [
        { decidedAt: { sort: direction, nulls: 'last' } },
        { requestedAt: direction },
        { id: direction },
      ];
    }
    return [{ requestedAt: direction }, { id: direction }];
  }
}
