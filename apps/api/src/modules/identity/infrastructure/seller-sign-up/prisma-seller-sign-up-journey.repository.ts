import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import type { SellerSignUpJourneyRepository } from '../../application/ports/seller-sign-up-journey.repository';
import type {
  SellerSignUpPageStart,
  SellerSignUpProgress,
} from '../../contracts/seller-sign-up-journeys.facade';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * {@link SellerSignUpJourneyRepository} on `identity.seller_sign_up_journeys`, scoped by Market in
 * every statement. Each step is one guarded UPDATE on the unique (market_id, request_id).
 */
export class PrismaSellerSignUpJourneyRepository implements SellerSignUpJourneyRepository {
  constructor(private readonly prisma: PrismaService) {}

  async asked(
    market: MarketContext,
    request: Parameters<SellerSignUpJourneyRepository['asked']>[1],
  ): Promise<void> {
    if (request.replaces !== null) {
      const { count } = await this.table(market).updateMany({
        where: {
          marketId: market.marketId,
          requestId: request.replaces,
          sellerId: null,
          hadAccount: false,
        },
        data: { requestId: request.requestId },
      });
      if (count > 0) return;
    }
    await this.table(market).createMany({
      data: [
        {
          id: request.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          requestId: request.requestId,
          startedAt: toDate(request.at),
          hadAccount: false,
        },
      ],
    });
  }

  async emailProven(
    market: MarketContext,
    requestId: Id<'SellerSignUpRequest'>,
    at: Temporal.Instant,
  ): Promise<void> {
    await this.table(market).updateMany({
      where: { marketId: market.marketId, requestId, emailProvenAt: null },
      data: { emailProvenAt: toDate(at) },
    });
  }

  async accountMade(
    market: MarketContext,
    requestId: Id<'SellerSignUpRequest'>,
    sellerId: Id<'Seller'>,
  ): Promise<void> {
    await this.table(market).updateMany({
      where: { marketId: market.marketId, requestId, sellerId: null, hadAccount: false },
      data: { sellerId },
    });
  }

  async hadAccount(market: MarketContext, requestId: Id<'SellerSignUpRequest'>): Promise<void> {
    await this.table(market).updateMany({
      where: { marketId: market.marketId, requestId, sellerId: null },
      data: { hadAccount: true },
    });
  }

  async startedSince(
    market: MarketContext,
    since: Temporal.Instant,
    after: SellerSignUpPageStart | null,
    limit: number,
  ): Promise<readonly SellerSignUpProgress[]> {
    const rows = await this.table(market).findMany({
      where: {
        marketId: market.marketId,
        // The lower bound the index (market_id, started_at, id) is read from.
        startedAt: { gte: toDate(after === null ? since : after.startedAt) },
        ...(after === null
          ? {}
          : {
              OR: [
                { startedAt: { gt: toDate(after.startedAt) } },
                { startedAt: toDate(after.startedAt), id: { gt: after.signUpId } },
              ],
            }),
      },
      orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true, startedAt: true, emailProvenAt: true, sellerId: true, hadAccount: true },
    });
    return rows.map((row) => ({
      signUpId: row.id as Id<'SellerSignUpJourney'>,
      startedAt: toInstant(row.startedAt),
      emailProvenAt: row.emailProvenAt === null ? null : toInstant(row.emailProvenAt),
      sellerId: row.sellerId as Id<'Seller'> | null,
      hadAccount: row.hadAccount,
    }));
  }

  async purgeStartedBefore(market: MarketContext, before: Temporal.Instant): Promise<number> {
    const { count } = await this.table(market).deleteMany({
      where: { marketId: market.marketId, startedAt: { lt: toDate(before) } },
    });
    return count;
  }

  private table(market: MarketContext) {
    return this.prisma.tx(market).identitySellerSignUpJourney;
  }
}
