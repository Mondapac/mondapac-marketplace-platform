import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CatalogFacade, OfferShippingSafety } from '../../catalog';
import { FacadeOrderGoods } from './facade-order-goods';

// What ordering reads from the catalog for the couriers, line by line.

const context = {} as CallContext;
const offer = (n: number) => `offer-${n}` as Id<'Offer'>;
const variant = (n: number) => `variant-${n}` as Id<'Variant'>;

describe('FacadeOrderGoods', () => {
  const fact: OfferShippingSafety = {
    storageTemperature: 'chilled',
    dangerousGoods: 'none',
    variants: new Map([
      [variant(1), { weightGrams: 700, sizeMm: { length: 1, width: 2, height: 3 } }],
    ]),
  };
  const reading = (answer: Awaited<ReturnType<CatalogFacade['offerShippingSafety']>>) => {
    const offerShippingSafety = jest.fn(() => Promise.resolve(answer));
    return { goods: new FacadeOrderGoods({ offerShippingSafety }), offerShippingSafety };
  };

  it('answers each line in order, with null for what is not stated', async () => {
    const { goods, offerShippingSafety } = reading(ok(new Map([[offer(1), fact]])));
    expect(
      await goods.goodsOf(context, [
        { offerId: offer(1), variantId: variant(1), quantity: 2 },
        { offerId: offer(1), variantId: variant(9), quantity: 1 },
        { offerId: offer(2), variantId: variant(1), quantity: 3 },
      ]),
    ).toEqual([
      {
        quantity: 2,
        weightGrams: 700,
        sizeMm: { length: 1, width: 2, height: 3 },
        temperature: 'chilled',
        dangerousGoods: 'none',
      },
      {
        quantity: 1,
        weightGrams: null,
        sizeMm: null,
        temperature: 'chilled',
        dangerousGoods: 'none',
      },
      { quantity: 3, weightGrams: null, sizeMm: null, temperature: null, dangerousGoods: null },
    ]);
    expect(offerShippingSafety).toHaveBeenCalledWith(context, [offer(1), offer(2)]);
  });

  it('throws when the catalog refuses, so nothing is priced on a guess', async () => {
    const { goods } = reading(err({ code: 'access.denied' }));
    await expect(
      goods.goodsOf(context, [{ offerId: offer(1), variantId: variant(1), quantity: 1 }]),
    ).rejects.toThrow('access.denied');
  });
});
