import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ShopPointsPrice,
  ShopPointsRepository,
} from '../application/ports/shop-points.repository';
import type { OrderPointsState } from '../domain/order-points';
import type { ShopPoints, ShopPointsCharge, ShopPointsTerms } from '../domain/shop-points';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const termsOf = (row: Prisma.LoyaltyShopTermsGetPayload<object>): ShopPointsTerms => ({
  sellerId: row.sellerId as Id<'Seller'>,
  version: row.version,
  perMajor: row.perMajor,
  // An empty list in the table means everything the shop sells.
  productIds: row.productIds.length === 0 ? null : (row.productIds as Id<'Product'>[]),
  pricePer100: row.pricePer100Minor,
  currency: row.currency,
  setAt: toInstant(row.setAt),
  setBy: row.setByAccountId as Id<'Account'>,
});

const pointsOf = (row: Prisma.LoyaltyShopPointsGetPayload<object>): ShopPoints => ({
  sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
  orderId: row.orderId as Id<'Order'>,
  accountId: row.accountId as Id<'Account'>,
  sellerId: row.sellerId as Id<'Seller'>,
  termsVersion: row.termsVersion,
  offerIds: row.offerIds.length === 0 ? null : (row.offerIds as Id<'Offer'>[]),
  goods: row.goodsMinor,
  given: row.given,
  reversed: row.reversed,
  state: row.state as OrderPointsState,
  pricePer100: row.pricePer100Minor,
  currency: row.currency,
  taxRateBps: row.taxRateBps,
  createdAt: toInstant(row.createdAt),
  settledAt: row.settledAt && toInstant(row.settledAt),
});

const chargeOf = (row: Prisma.LoyaltyShopChargeGetPayload<object>): ShopPointsCharge => ({
  id: row.id as Id<'LoyaltyShopCharge'>,
  sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
  kind: row.kind as ShopPointsCharge['kind'],
  points: row.points,
  amount: row.amountMinor,
  createdAt: toInstant(row.createdAt),
});

/** {@link ShopPointsRepository} on the `loyalty` tables, scoped by `marketId` in every `where`. */
export class PrismaShopPointsRepository implements ShopPointsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async price(market: MarketContext): Promise<ShopPointsPrice | null> {
    const row = await this.prisma.tx(market).loyaltyShopPrice.findFirst({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
    });
    if (row === null) return null;
    return {
      version: row.version,
      pricePer100: row.pricePer100Minor,
      currency: row.currency,
      setAt: toInstant(row.setAt),
      setBy: row.setByAccountId as Id<'Account'>,
    };
  }

  async addPrice(market: MarketContext, price: ShopPointsPrice) {
    const inserted = await this.prisma.tx(market).loyaltyShopPrice.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          version: price.version,
          pricePer100Minor: price.pricePer100,
          currency: price.currency,
          setAt: toDate(price.setAt),
          setByAccountId: price.setBy,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }

  async terms(market: MarketContext, sellerId: Id<'Seller'>) {
    const row = await this.prisma.tx(market).loyaltyShopTerms.findFirst({
      where: { marketId: market.marketId, sellerId },
      orderBy: { version: 'desc' },
    });
    return row && termsOf(row);
  }

  async termsAt(market: MarketContext, sellerIds: readonly Id<'Seller'>[], at: Temporal.Instant) {
    const found: ShopPointsTerms[] = [];
    // One short read by the primary key for each shop: `distinct` would load every version of all.
    for (const sellerId of new Set(sellerIds)) {
      const row = await this.prisma.tx(market).loyaltyShopTerms.findFirst({
        where: { marketId: market.marketId, sellerId, setAt: { lte: toDate(at) } },
        orderBy: { version: 'desc' },
      });
      if (row !== null) found.push(termsOf(row));
    }
    return found;
  }

  async addTerms(market: MarketContext, terms: ShopPointsTerms) {
    const inserted = await this.prisma.tx(market).loyaltyShopTerms.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerId: terms.sellerId,
          version: terms.version,
          perMajor: terms.perMajor,
          productIds: [...(terms.productIds ?? [])],
          pricePer100Minor: terms.pricePer100,
          currency: terms.currency,
          setAt: toDate(terms.setAt),
          setByAccountId: terms.setBy,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }

  async add(market: MarketContext, all: readonly ShopPoints[]) {
    await this.prisma.tx(market).loyaltyShopPoints.createMany({
      data: all.map(({ goods, pricePer100, offerIds, createdAt, settledAt, ...points }) => ({
        ...points,
        marketId: market.marketId,
        tenantId: market.tenantId,
        offerIds: [...(offerIds ?? [])],
        goodsMinor: goods,
        pricePer100Minor: pricePer100,
        createdAt: toDate(createdAt),
        settledAt: settledAt && toDate(settledAt),
      })),
    });
  }

  async find(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const row = await this.prisma.tx(market).loyaltyShopPoints.findFirst({
      where: { marketId: market.marketId, sellerOrderId },
    });
    return row && pointsOf(row);
  }

  async save(market: MarketContext, { sellerOrderId, reversed, state, settledAt }: ShopPoints) {
    await this.prisma.tx(market).loyaltyShopPoints.updateMany({
      where: { marketId: market.marketId, sellerOrderId },
      data: { reversed, state, settledAt: settledAt && toDate(settledAt) },
    });
  }

  async endWaiting(market: MarketContext, accountId: Id<'Account'>, now: Temporal.Instant) {
    await this.prisma.tx(market).loyaltyShopPoints.updateMany({
      where: { marketId: market.marketId, accountId, state: 'WAITING' },
      data: { state: 'ENDED', settledAt: toDate(now) },
    });
  }

  async addCharge(market: MarketContext, charge: ShopPointsCharge) {
    await this.prisma.tx(market).loyaltyShopCharge.create({
      data: {
        id: charge.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerOrderId: charge.sellerOrderId,
        kind: charge.kind,
        points: charge.points,
        amountMinor: charge.amount,
        createdAt: toDate(charge.createdAt),
      },
    });
  }

  async openCharges(
    market: MarketContext,
    of: Id<'SellerOrder'> | null,
    after: Id<'LoyaltyShopCharge'> | null,
    limit: number,
  ) {
    const rows = await this.prisma.tx(market).loyaltyShopCharge.findMany({
      where: {
        marketId: market.marketId,
        postedAt: null,
        ...(of === null ? {} : { sellerOrderId: of }),
        ...(after === null ? {} : { id: { gt: after } }),
      },
      orderBy: { id: 'asc' },
      take: limit,
      include: { shopPoints: true },
    });
    return rows.map((row) => ({ charge: chargeOf(row), points: pointsOf(row.shopPoints) }));
  }

  async markPosted(market: MarketContext, id: Id<'LoyaltyShopCharge'>, now: Temporal.Instant) {
    await this.prisma.tx(market).loyaltyShopCharge.updateMany({
      where: { marketId: market.marketId, id, postedAt: null },
      data: { postedAt: toDate(now) },
    });
  }
}
