import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, TimeSpan } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { sellUnitKey, type CatalogFacade } from '../../catalog';
import { sellUnitKeyOf, type InventoryFacade } from '../../inventory';
import { MAX_PRICE_DAYS_SPANS, type PricingFacade } from '../../pricing';
import type { SellersFacade } from '../../sellers';
import { FacadePriceHistory, FacadeSellerActivity } from './facade-seller-price-reads';

// The bindings of promotions' seller-age and price-history ports to the sellers, catalog,
// inventory and pricing facades, on both Market fixtures: the caller's context passes unchanged, and every refusal or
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
  const unit = { sellerId, offerId: id<'Offer'>(2), variantId: id<'Variant'>(3) };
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
    const FROM = SINCE.subtract({ hours: 24 });
    const other = {
      sellerId: id<'Seller'>(6),
      offerId: id<'Offer'>(4),
      variantId: id<'Variant'>(5),
    };
    const keyOf = ({ offerId, variantId }: typeof unit) => ({ offerId, variantId });
    const day = (n: number) => SINCE.add({ hours: n * 24 });
    const ALWAYS: readonly TimeSpan[] = [{ from: SINCE, to: null }];
    type Spans = readonly (readonly [typeof unit, readonly TimeSpan[]])[];
    const onSale =
      (...units: Spans): CatalogFacade['onSaleSpans'] =>
      () =>
        Promise.resolve(ok(new Map(units.map(([key, spans]) => [sellUnitKey(key), spans]))));
    const inStock =
      (...units: Spans): InventoryFacade['inStockSpans'] =>
      () =>
        Promise.resolve(ok(new Map(units.map(([key, spans]) => [sellUnitKeyOf(key), spans]))));
    const selling =
      (
        ...sellers: readonly (readonly [Id<'Seller'>, readonly TimeSpan[]])[]
      ): SellersFacade['sellingSpansOf'] =>
      () =>
        Promise.resolve(ok(new Map(sellers)));
    const over = (
      daysAtPrice: PricingFacade['daysAtPrice'],
      onSaleSpans = onSale([unit, ALWAYS]),
      inStockSpans = inStock([unit, ALWAYS]),
      sellingSpansOf = selling([sellerId, ALWAYS], [other.sellerId, ALWAYS]),
    ) =>
      new FacadePriceHistory(
        { daysAtPrice },
        { onSaleSpans },
        { inStockSpans },
        { sellingSpansOf },
      );
    const ask = { unit, price };

    it('asks catalog, inventory and sellers, then pricing, once for the whole list, in order', async () => {
      const calls: unknown[] = [];
      const reads = over(
        (...args) => {
          calls.push(args);
          return Promise.resolve(ok([28, null]));
        },
        (...args) => {
          calls.push(args);
          return onSale([unit, ALWAYS])(...args);
        },
        (...args) => {
          calls.push(args);
          return inStock([unit, ALWAYS])(...args);
        },
        (...args) => {
          calls.push(args);
          return selling([sellerId, ALWAYS])(...args);
        },
      );
      expect(await reads.daysSoldAtPrice(context, [ask, ask], 90, FROM)).toEqual([
        { days: 28, during: ALWAYS },
        null,
      ]);
      const asked = { key: keyOf(unit), price, during: ALWAYS };
      expect(calls).toEqual([
        [context, [unit], FROM],
        [context, [unit], FROM],
        [context, [sellerId], FROM],
        [context, [asked, asked], 90],
      ]);
    });

    it('counts only the time the unit was on sale and in stock and its seller could sell', async () => {
      const asked: unknown[] = [];
      const reads = over(
        (_ctx, asks) => {
          asked.push(asks[0]!.during);
          return Promise.resolve(ok([9]));
        },
        onSale([
          unit,
          [
            { from: day(0), to: day(10) },
            { from: day(20), to: null },
          ],
        ]),
        inStock([unit, [{ from: day(5), to: day(24) }]]),
        selling([
          sellerId,
          [
            { from: day(0), to: day(6) },
            { from: day(8), to: null },
          ],
        ]),
      );
      const during = [
        { from: day(5), to: day(6) },
        { from: day(8), to: day(10) },
        { from: day(20), to: day(24) },
      ];
      expect(await reads.daysSoldAtPrice(context, [ask], 90, FROM)).toEqual([{ days: 9, during }]);
      expect(asked).toEqual([during]);
    });

    it('leaves out a unit nobody could buy, and keeps the order of the others', async () => {
      const calls: unknown[] = [];
      const daysAtPrice: PricingFacade['daysAtPrice'] = (_ctx, asks) => {
        calls.push(asks);
        return Promise.resolve(ok([28]));
      };
      const soldOut = { unit: other, price };
      const wrongVariant = { unit: { ...unit, variantId: other.variantId }, price };
      const catalog = onSale([other, ALWAYS], [unit, ALWAYS]);
      expect(
        await over(daysAtPrice, catalog).daysSoldAtPrice(
          context,
          [soldOut, wrongVariant, ask],
          90,
          FROM,
        ),
      ).toEqual([null, null, { days: 28, during: ALWAYS }]);
      expect(calls).toEqual([[{ key: keyOf(unit), price, during: ALWAYS }]]);
      // Nothing was ever on sale, or the history is too cut up to ask: pricing is not asked.
      const cutUp = Array.from({ length: MAX_PRICE_DAYS_SPANS + 1 }, (_, n) => ({
        from: SINCE.add({ minutes: 2 * n }),
        to: SINCE.add({ minutes: 2 * n + 1 }),
      }));
      for (const spans of [[], cutUp]) {
        const reads = over(daysAtPrice, onSale([unit, spans]));
        expect(await reads.daysSoldAtPrice(context, [ask], 90, FROM)).toEqual([null]);
      }
      // Another seller's days are nobody's proof, and a seller not in the answer is not known.
      const elsewhere = over(daysAtPrice, undefined, undefined, selling([other.sellerId, ALWAYS]));
      expect(await elsewhere.daysSoldAtPrice(context, [ask], 90, FROM)).toEqual([null]);
      expect(await over(daysAtPrice).daysSoldAtPrice(context, [], 90, FROM)).toEqual([]);
      expect(calls).toHaveLength(1);
    });

    it('answers null for every ask on a refusal and a fault of any of the four', async () => {
      const refusal = () =>
        Promise.resolve(err({ code: 'validation.failed' as const, fields: [] }));
      const down = () => Promise.reject(new Error('down'));
      const days = () => Promise.resolve(ok([28, 28]));
      for (const reads of [
        over(refusal),
        over(down),
        over(days, refusal),
        over(days, down),
        over(days, undefined, refusal),
        over(days, undefined, down),
        over(days, undefined, undefined, refusal),
        over(days, undefined, undefined, down),
      ]) {
        expect(await reads.daysSoldAtPrice(context, [ask, ask], 90, FROM)).toEqual([null, null]);
      }
    });
  });
});
