import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { CatalogFacade, OfferSellUnitsMap } from '../../catalog';
import type { PricingFacade } from '../../pricing';
import type { SellersFacade } from '../../sellers';
import { FacadePriceHistory, FacadeSellerActivity } from './facade-seller-price-reads';

// The bindings of promotions' seller-age and price-history ports to the sellers, catalog and
// pricing facades, on both Market fixtures: the caller's context passes unchanged, and every refusal or
// fault is "unknown" (null), which the rules read as fail closed.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SINCE = Temporal.Instant.from('2026-09-01T00:00:00Z');

describe.each(['AU', 'ZZ'] as const)('promotions facade reads in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'anonymous');
  const sellerId = id<'Seller'>(1);
  const unit = { offerId: id<'Offer'>(2), variantId: id<'Variant'>(3) };
  const price = money(1999n, code === 'AU' ? 'AUD' : 'JPY');

  describe('FacadeSellerActivity', () => {
    const over = (activeSinceOf: SellersFacade['activeSinceOf']) =>
      new FacadeSellerActivity({ activeSinceOf } as SellersFacade);

    it('answers the instant sellers gives, with the caller context unchanged', async () => {
      const calls: unknown[] = [];
      const reads = over((ctx, seller) => {
        calls.push([ctx, seller]);
        return Promise.resolve(ok(SINCE));
      });
      expect(await reads.activeSince(context, sellerId)).toBe(SINCE);
      expect(calls).toEqual([[context, sellerId]]);
    });

    it('answers null for a seller never approved, a refusal and a fault', async () => {
      expect(await over(() => Promise.resolve(ok(null))).activeSince(context, sellerId)).toBe(null);
      expect(
        await over(() =>
          Promise.resolve(err({ code: 'sellers.unavailable' as const })),
        ).activeSince(context, sellerId),
      ).toBe(null);
      expect(
        await over(() => Promise.reject(new Error('down'))).activeSince(context, sellerId),
      ).toBe(null);
    });
  });

  describe('the zone a seller works in', () => {
    const zoneOf = (operatingZones: SellersFacade['operatingZones']) =>
      new FacadeSellerActivity({ operatingZones } as SellersFacade).operatingZone(
        context,
        sellerId,
      );

    it('is of the one seller asked for, and none without an approved file', async () => {
      const calls: unknown[] = [];
      const zone = await zoneOf((ctx, sellers) => {
        calls.push([ctx, sellers]);
        return Promise.resolve(ok(new Map([[sellerId, 'Australia/Perth']])));
      });
      expect(zone).toEqual({ zone: 'Australia/Perth' });
      expect(calls).toEqual([[context, [sellerId]]]);
      expect(await zoneOf(() => Promise.resolve(ok(new Map())))).toEqual({ zone: null });
    });

    it('is unknown after a refusal and a fault', async () => {
      expect(
        await zoneOf(() => Promise.resolve(err({ code: 'sellers.unavailable' as const }))),
      ).toBeNull();
      expect(await zoneOf(() => Promise.reject(new Error('down')))).toBeNull();
    });
  });

  describe('FacadePriceHistory', () => {
    type Units = Awaited<ReturnType<CatalogFacade['offerSellUnits']>>;
    const other = { offerId: id<'Offer'>(4), variantId: id<'Variant'>(5) };
    /** Catalog's answer: since when buyers could see each unit. */
    const published = (
      ...units: (readonly [typeof unit, Temporal.Instant | null])[]
    ): (() => Promise<Units>) => {
      const map: OfferSellUnitsMap = new Map(
        units.map(([{ offerId, variantId }, publishedSince]) => [
          offerId,
          {
            sellerId,
            productId: id<'Product'>(6),
            status: 'published',
            listed: true,
            sellUnits: [
              { variantId, state: 'published', selling: true, variantSku: null, publishedSince },
            ],
          },
        ]),
      );
      return () => Promise.resolve(ok(map));
    };
    const over = (
      daysAtPrice: PricingFacade['daysAtPrice'],
      offerSellUnits: CatalogFacade['offerSellUnits'] = published([unit, SINCE]),
    ) => new FacadePriceHistory({ daysAtPrice }, { offerSellUnits });

    const ask = { unit, price };

    it('asks catalog, then pricing, once for the whole list, in order', async () => {
      const calls: unknown[] = [];
      const reads = over(
        (ctx, asks, windowDays) => {
          calls.push([ctx, asks, windowDays]);
          return Promise.resolve(ok([28, null]));
        },
        (ctx, offerIds) => {
          calls.push([ctx, offerIds]);
          return published([unit, SINCE])();
        },
      );
      expect(await reads.daysSoldAtPrice(context, [ask, ask], 90)).toEqual([
        { days: 28, since: SINCE },
        null,
      ]);
      const asked = { key: unit, price, since: SINCE };
      expect(calls).toEqual([
        [context, [unit.offerId]],
        [context, [asked, asked], 90],
      ]);
    });

    it('leaves out a unit buyers never saw, and keeps the order of the others', async () => {
      const calls: unknown[] = [];
      const daysAtPrice: PricingFacade['daysAtPrice'] = (_ctx, asks) => {
        calls.push(asks);
        return Promise.resolve(ok([28]));
      };
      const draft = { unit: other, price };
      const wrongVariant = { unit: { ...unit, variantId: other.variantId }, price };
      const unknown = { unit: { ...unit, offerId: id<'Offer'>(9) }, price };
      const catalog = published([other, null], [unit, SINCE]);
      expect(
        await over(daysAtPrice, catalog).daysSoldAtPrice(
          context,
          [draft, wrongVariant, unknown, ask],
          90,
        ),
      ).toEqual([null, null, null, { days: 28, since: SINCE }]);
      expect(calls).toEqual([[{ key: unit, price, since: SINCE }]]);
      // Nothing was ever published: pricing is not asked.
      expect(await over(daysAtPrice, catalog).daysSoldAtPrice(context, [draft], 90)).toEqual([
        null,
      ]);
      expect(await over(daysAtPrice, catalog).daysSoldAtPrice(context, [], 90)).toEqual([]);
      expect(calls).toHaveLength(1);
    });

    it('answers null for every ask on a refusal and a fault of either', async () => {
      const refusal = () =>
        Promise.resolve(err({ code: 'validation.failed' as const, fields: [] }));
      const down = () => Promise.reject(new Error('down'));
      const days = () => Promise.resolve(ok([28, 28]));
      for (const reads of [over(refusal), over(down), over(days, refusal), over(days, down)]) {
        expect(await reads.daysSoldAtPrice(context, [ask, ask], 90)).toEqual([null, null]);
      }
    });
  });
});
