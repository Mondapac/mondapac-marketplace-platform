import { money, Temporal } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { SiteOfferAnswer } from '../domain/slider-offers';
import { OffersRegistry } from './popup-offers-registry';

const context = testCallContext(testMarketContext('AU', 'default'), 'anonymous');
const clock = new FixedClock(Temporal.Instant.from('2026-12-24T00:00:00Z'));
const PRODUCT = '01990000-0000-7000-8000-0000000000a1';
const ref = { kind: 'product-special', productId: PRODUCT } as const;
const registryWith = (answer: SiteOfferAnswer) =>
  new OffersRegistry(
    { describeMany: () => Promise.resolve(new Map([[`product-special:${PRODUCT}`, answer]])) },
    clock,
  );
const special = (extra: object = {}): SiteOfferAnswer => ({
  status: 'found',
  offer: {
    standing: 'open',
    heldBy: null,
    startsAt: null,
    endsAt: Temporal.Instant.from('2026-12-25T00:00:00Z'),
    timeZone: 'Australia/Brisbane',
    label: 'Lamb shoulder',
    line: {
      kind: 'price',
      price: money(1250n, 'AUD'),
      was: null,
      from: false,
      taxInclusive: true,
    },
    ...extra,
  },
});

describe('the offers behind a popup', () => {
  it('reads a product on special from the shared site offers, with its name', async () => {
    expect(await registryWith(special()).describe(context, ref)).toMatchObject({
      status: 'found',
      offer: { kind: 'price', productName: 'Lamb shoulder', live: true },
    });
  });

  it('has nothing to advertise without a special now, and fails closed on no answer', async () => {
    expect(
      await registryWith(special({ standing: 'waiting', line: null })).describe(context, ref),
    ).toEqual({ status: 'missing' });
    expect(await registryWith({ status: 'unavailable' }).describe(context, ref)).toEqual({
      status: 'unavailable',
    });
  });

  it('answers unavailable for a platform offer until promotions registers', async () => {
    const registry = registryWith(special());
    expect(await registry.describe(context, { kind: 'first-order' })).toEqual({
      status: 'unavailable',
    });
    registry.register({ describe: () => Promise.resolve({ status: 'missing' }) });
    expect(registry.bound).toBe(true);
    expect(await registry.describe(context, { kind: 'first-order' })).toEqual({
      status: 'missing',
    });
  });
});
