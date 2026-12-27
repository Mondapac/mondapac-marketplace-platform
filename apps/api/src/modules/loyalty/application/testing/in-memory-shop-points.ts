import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { ShopPoints, ShopPointsCharge, ShopPointsTerms } from '../../domain/shop-points';
import type { ShopPointsPrice, ShopPointsRepository } from '../ports/shop-points.repository';

/** {@link ShopPointsRepository} of one Market in memory, for the use-case tests. */
export class InMemoryShopPoints implements ShopPointsRepository {
  readonly prices: ShopPointsPrice[] = [];
  readonly allTerms: ShopPointsTerms[] = [];
  readonly rows = new Map<string, ShopPoints>();
  readonly charges: (ShopPointsCharge & { posted: boolean })[] = [];

  price() {
    return Promise.resolve(this.prices.at(-1) ?? null);
  }

  addPrice(_market: MarketContext, price: ShopPointsPrice) {
    if (this.prices.some(({ version }) => version === price.version)) return Promise.resolve(false);
    this.prices.push(price);
    return Promise.resolve(true);
  }

  terms(_market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.allTerms.filter((one) => one.sellerId === sellerId).at(-1) ?? null);
  }

  termsAt(_market: MarketContext, sellerIds: readonly Id<'Seller'>[], at: Temporal.Instant) {
    return Promise.resolve(
      [...new Set(sellerIds)].flatMap(
        (sellerId) =>
          this.allTerms
            .filter((one) => one.sellerId === sellerId)
            .filter(({ setAt }) => Temporal.Instant.compare(setAt, at) <= 0)
            .at(-1) ?? [],
      ),
    );
  }

  addTerms(_market: MarketContext, terms: ShopPointsTerms) {
    const taken = this.allTerms.some(
      ({ sellerId, version }) => sellerId === terms.sellerId && version === terms.version,
    );
    if (!taken) this.allTerms.push(terms);
    return Promise.resolve(!taken);
  }

  add(_market: MarketContext, all: readonly ShopPoints[]) {
    for (const one of all) this.rows.set(one.sellerOrderId, one);
    return Promise.resolve();
  }

  find(_market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    return Promise.resolve(this.rows.get(sellerOrderId) ?? null);
  }

  save(_market: MarketContext, points: ShopPoints) {
    this.rows.set(points.sellerOrderId, points);
    return Promise.resolve();
  }

  endWaiting(_market: MarketContext, accountId: Id<'Account'>, now: Temporal.Instant) {
    for (const [key, one] of this.rows) {
      if (one.accountId !== accountId || one.state !== 'WAITING') continue;
      this.rows.set(key, { ...one, state: 'ENDED', settledAt: now });
    }
    return Promise.resolve();
  }

  addCharge(_market: MarketContext, charge: ShopPointsCharge) {
    this.charges.push({ ...charge, posted: false });
    return Promise.resolve();
  }

  openCharges(
    _market: MarketContext,
    of: Id<'SellerOrder'> | null,
    after: Id<'LoyaltyShopCharge'> | null,
    limit: number,
  ) {
    return Promise.resolve(
      this.charges
        .filter(({ posted }) => !posted)
        .filter(({ sellerOrderId }) => of === null || sellerOrderId === of)
        .filter(({ id }) => after === null || id > after)
        .slice(0, limit)
        .map(({ id, sellerOrderId, kind, points, amount, createdAt }) => ({
          charge: { id, sellerOrderId, kind, points, amount, createdAt },
          points: this.rows.get(sellerOrderId)!,
        })),
    );
  }

  markPosted(_market: MarketContext, id: Id<'LoyaltyShopCharge'>) {
    for (const charge of this.charges) if (charge.id === id) charge.posted = true;
    return Promise.resolve();
  }
}
