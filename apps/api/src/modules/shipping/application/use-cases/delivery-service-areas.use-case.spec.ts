import { err, ok } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import { TEST_MARKETS } from '../../../../../test/support/test-config';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { ShippingDependencies } from '../shipping-dependencies';
import { DeliveryServiceAreasQuery } from './delivery-service-areas.use-case';

// `shipping.delivery-service-areas` (marketing plan PR 5.2): the ServiceArea of a charged quote's
// drop-off, mapped in shipping so that customers gets a code and never a postcode.

const id = (n: number) =>
  `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}` as Id<'DeliveryQuote'>;

describe.each(TEST_MARKETS)('shipping delivery service areas in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');
  const setup = (down = false) => {
    const stored = new Map([
      [id(1), '4000'],
      [id(2), '9999'],
    ]);
    return new DeliveryServiceAreasQuery(openGate(), {
      unitOfWork: {
        run: (_market: unknown, work: () => Promise<unknown>) => work(),
      } as unknown as UnitOfWork,
      quotes: {
        dropoffPostcodesOf: (_m: unknown, ids: readonly Id<'DeliveryQuote'>[]) =>
          Promise.resolve(new Map([...stored].filter(([quote]) => ids.includes(quote)))),
      },
      carrierPolicy: {
        serviceAreaOf: (_m: unknown, postcode: string) =>
          down
            ? Promise.reject(new Error('areas down'))
            : Promise.resolve(postcode === '4000' ? 'city-north' : null),
      },
    } as unknown as ShippingDependencies);
  };

  it('answers the area code of each known quote, and no postcode', async () => {
    expect(await setup().execute(system, { quoteIds: [id(1), id(2), id(3)] })).toEqual(
      ok(new Map([[id(1), 'city-north']])),
    );
  });

  it('is unavailable, not "in no area", when the areas cannot be read', async () => {
    expect(await setup(true).execute(system, { quoteIds: [id(1)] })).toEqual(
      err({ code: 'shipping.unavailable' }),
    );
  });

  it('checks the whole request, and answers the system actor only', async () => {
    const query = setup();
    expect(await query.execute(system, { quoteIds: [] })).toEqual(ok(new Map()));
    for (const quoteIds of [null, ['x'], Array.from({ length: 101 }, (_, n) => id(n + 1))])
      expect(await query.execute(system, { quoteIds })).toEqual(err({ code: 'validation.failed' }));
    await expectSystemOnly(code, (context) => query.execute(context, { quoteIds: [] }));
  });
});
