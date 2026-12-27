import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  TermsRequestRecord,
  TermsRequestRepository,
} from '../application/ports/terms-requests';
import type { TermsRequest } from '../domain/terms-request';

const MAX_IDS = 100;
const OPEN = { acceptedAt: null, closedAt: null } as const;

interface Row {
  readonly id: string;
  readonly sellerId: string;
  readonly versionNo: number;
  readonly askedAt: Date;
  readonly dueAt: Date;
  readonly timeZone: string;
  readonly stops: boolean;
  readonly toldAt: Date | null;
  readonly remindedAt: Date | null;
  readonly stoppedNoticeAt: Date | null;
  readonly acceptedAt: Date | null;
  readonly closedAt: Date | null;
  readonly version: number;
}

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const orNull = <A, B>(value: A | null, map: (value: A) => B): B | null =>
  value === null ? null : map(value);
const toInstant = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime());

const toRequest = (row: Row): TermsRequest => ({
  id: row.id as Id<'SellerTermsRequest'>,
  sellerId: row.sellerId as Id<'Seller'>,
  versionNo: row.versionNo,
  askedAt: toInstant(row.askedAt),
  dueAt: toInstant(row.dueAt),
  timeZone: row.timeZone,
  stops: row.stops,
  toldAt: orNull(row.toldAt, toInstant),
  remindedAt: orNull(row.remindedAt, toInstant),
  stoppedNoticeAt: orNull(row.stoppedNoticeAt, toInstant),
  version: row.version,
});

/** {@link TermsRequestRepository} on `sellers.terms_requests`. */
export class PrismaTermsRequestRepository implements TermsRequestRepository {
  constructor(private readonly prisma: PrismaService) {}

  async openOf(market: MarketContext, sellerIds: readonly Id<'Seller'>[]) {
    if (sellerIds.length > MAX_IDS) throw new RangeError('terms requests: at most 100 ids');
    if (sellerIds.length === 0) return new Map<Id<'Seller'>, TermsRequest>();
    const rows = await this.#table(market).findMany({
      where: { marketId: market.marketId, sellerId: { in: [...sellerIds] }, ...OPEN },
    });
    return new Map(rows.map((row) => [row.sellerId as Id<'Seller'>, toRequest(row)]));
  }

  async latestOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<TermsRequestRecord | null> {
    const row = await this.#table(market).findFirst({
      where: { marketId: market.marketId, sellerId },
      // Ids grow with time, for two of one instant.
      orderBy: [{ askedAt: 'desc' }, { id: 'desc' }],
    });
    return row === null
      ? null
      : {
          ...toRequest(row),
          acceptedAt: orNull(row.acceptedAt, toInstant),
          closedAt: orNull(row.closedAt, toInstant),
        };
  }

  async add(market: MarketContext, request: TermsRequest): Promise<boolean> {
    const { count } = await this.#table(market).createMany({
      data: [
        {
          ...request,
          marketId: market.marketId,
          tenantId: market.tenantId,
          askedAt: toDate(request.askedAt),
          dueAt: toDate(request.dueAt),
          toldAt: orNull(request.toldAt, toDate),
          remindedAt: orNull(request.remindedAt, toDate),
          stoppedNoticeAt: orNull(request.stoppedNoticeAt, toDate),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async change(market: MarketContext, next: TermsRequest): Promise<boolean> {
    const { count } = await this.#table(market).updateMany({
      where: {
        marketId: market.marketId,
        sellerId: next.sellerId,
        id: next.id,
        version: next.version - 1,
        ...OPEN,
      },
      data: {
        stops: next.stops,
        remindedAt: orNull(next.remindedAt, toDate),
        stoppedNoticeAt: orNull(next.stoppedNoticeAt, toDate),
        version: next.version,
      },
    });
    return count === 1;
  }

  async end(
    market: MarketContext,
    request: Pick<TermsRequest, 'id' | 'sellerId' | 'version'>,
    how: 'accepted' | 'closed',
    at: Temporal.Instant,
  ): Promise<boolean> {
    const { id, sellerId, version } = request;
    const { count } = await this.#table(market).updateMany({
      where: { marketId: market.marketId, sellerId, id, version, ...OPEN },
      data: {
        ...(how === 'accepted' ? { acceptedAt: toDate(at) } : { closedAt: toDate(at) }),
        version: version + 1,
      },
    });
    return count === 1;
  }

  async acceptedUpTo(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    versionNo: number,
    at: Temporal.Instant,
  ): Promise<void> {
    const accept = async () => {
      const { count } = await this.#table(market).updateMany({
        where: { marketId: market.marketId, sellerId, versionNo: { lte: versionNo }, ...OPEN },
        data: { acceptedAt: toDate(at), version: { increment: 1 } },
      });
      return count;
    };
    // The job may be replacing the request in a unit of its own: this statement then waited for it and
    // found the old one closed. Only a second statement sees the new one.
    if ((await accept()) === 0) await accept();
  }

  async told(
    market: MarketContext,
    { id, sellerId }: Pick<TermsRequest, 'id' | 'sellerId'>,
    at: Temporal.Instant,
  ): Promise<void> {
    // No new version: the job may change the request meanwhile, and this stamp takes nothing from it.
    await this.#table(market).updateMany({
      where: { marketId: market.marketId, sellerId, id, toldAt: null, ...OPEN },
      data: { toldAt: toDate(at) },
    });
  }

  async closeOpen(market: MarketContext, limit: number, at: Temporal.Instant): Promise<number> {
    const rows = await this.#table(market).findMany({
      where: { marketId: market.marketId, ...OPEN },
      orderBy: { sellerId: 'asc' },
      take: limit,
      select: { id: true },
    });
    if (rows.length === 0) return 0;
    const { count } = await this.#table(market).updateMany({
      where: { marketId: market.marketId, id: { in: rows.map((row) => row.id) }, ...OPEN },
      data: { closedAt: toDate(at), version: { increment: 1 } },
    });
    return count;
  }

  #table(market: MarketContext) {
    return this.prisma.tx(market).sellersTermsRequest;
  }
}
