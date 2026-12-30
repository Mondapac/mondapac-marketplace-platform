import { err, money, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { SearchAssistantFacade } from '../../search';
import { FacadeBasketSources, profileForBasket, type FoodReads } from './facade-basket-sources';

const context = testCallContext(testMarketContext('AU', 'default'), 'anonymous');
const searching = (answer: Awaited<ReturnType<SearchAssistantFacade['searchProducts']>>) =>
  ({ searchProducts: () => Promise.resolve(answer) }) as unknown as SearchAssistantFacade;

const noUnits = () => Promise.resolve(err({ code: 'cart.offer-not-purchasable' as const }));

describe('FacadeBasketSources', () => {
  it('maps a result to a candidate with its price', async () => {
    const sources = new FacadeBasketSources(
      searching(
        ok([
          {
            offerId: 'o1',
            productId: 'p1',
            sellerId: 's1',
            name: 'Rice',
            shortText: null,
            sellerName: 'Farm',
            price: money(500n, 'AUD'),
            regularPrice: null,
            taxInclusive: true,
            priceFrom: false,
          },
        ] as never),
      ),
      () => Promise.resolve('single-store'),
      noUnits,
    );
    expect(await sources.candidates(context, 'rice')).toEqual(
      ok([
        {
          offerId: 'o1',
          productId: 'p1',
          sellerId: 's1',
          sellerName: 'Farm',
          name: 'Rice',
          price: money(500n, 'AUD'),
          priceFrom: false,
          taxInclusive: true,
          regularPrice: null,
        },
      ]),
    );
    expect(await sources.cartMode(context)).toBe('single-store');
  });

  it('treats a refused query as no results but a failed read as an error', async () => {
    const refused = new FacadeBasketSources(
      searching(err({ code: 'validation.failed' })),
      () => Promise.resolve('multi-store'),
      noUnits,
    );
    expect(await refused.candidates(context, 'x')).toEqual(ok([]));
    const down = new FacadeBasketSources(
      searching(err({ code: 'search.unavailable' })),
      () => Promise.resolve('multi-store'),
      noUnits,
    );
    expect(await down.candidates(context, 'rice')).toEqual(err({ code: 'unavailable' }));
  });

  it('answers multi-store when the cart mode cannot be read', async () => {
    const sources = new FacadeBasketSources(
      searching(ok([])),
      () => Promise.reject(new Error('x')),
      noUnits,
    );
    expect(await sources.cartMode(context)).toBe('multi-store');
  });

  it('maps the sell units of an offer, and answers unavailable when they cannot be read', async () => {
    const unit = { variantId: 'v1', unitPrice: money(500n, 'AUD'), maxQuantity: 7 };
    const reading = new FacadeBasketSources(
      searching(ok([])),
      () => Promise.resolve('multi-store'),
      () => Promise.resolve(ok([unit])),
    );
    expect(await reading.units(context, 'o1')).toEqual(ok([unit]));
    const refused = new FacadeBasketSources(
      searching(ok([])),
      () => Promise.resolve('multi-store'),
      noUnits,
    );
    expect(await refused.units(context, 'o1')).toEqual(err({ code: 'unavailable' }));
    const failing = new FacadeBasketSources(
      searching(ok([])),
      () => Promise.resolve('multi-store'),
      () => Promise.reject(new Error('x')),
    );
    expect(await failing.units(context, 'o1')).toEqual(err({ code: 'unavailable' }));
  });

  it('passes on that the consent is outdated, never as "no profile"; any other failure is unavailable', async () => {
    const reading = (profile: FoodReads['profile']) =>
      new FacadeBasketSources(searching(ok([])), () => Promise.resolve('multi-store'), noUnits, {
        dietFacts: () => Promise.resolve(ok(new Map())),
        profile,
        display: () => Promise.resolve({ buyerDisplay: true, readable: true }),
      }).foodProfile(context);
    expect(await reading(() => Promise.resolve(err({ code: 'consent-outdated' })))).toEqual(
      err({ code: 'consent-outdated' }),
    );
    expect(await reading(() => Promise.resolve(err({ code: 'customers.unavailable' })))).toEqual(
      err({ code: 'unavailable' }),
    );
    expect(await reading(() => Promise.reject(new Error('down')))).toEqual(
      err({ code: 'unavailable' }),
    );
    expect(await reading(() => Promise.resolve(ok(null)))).toEqual(ok(null));
  });

  it('never reads an outdated consent as "nothing saved"', () => {
    const saved = {
      allergens: [{ code: 'peanut', level: 'allergy' as const }],
      diets: ['vegetarian'],
    };
    expect(profileForBasket({ status: 'none' })).toEqual(ok(null));
    expect(profileForBasket({ status: 'saved', ...saved })).toEqual(ok(saved));
    expect(profileForBasket({ status: 'consent-outdated' })).toEqual(
      err({ code: 'consent-outdated' }),
    );
  });

  it('tells "off" from settings that could not be read', async () => {
    const shown = (display: FoodReads['display']) =>
      new FacadeBasketSources(searching(ok([])), () => Promise.resolve('multi-store'), noUnits, {
        dietFacts: () => Promise.resolve(ok(new Map())),
        profile: () => Promise.resolve(ok(null)),
        display,
      }).foodDisplay(context);
    expect(await shown(() => Promise.resolve({ buyerDisplay: true, readable: true }))).toBe(true);
    expect(await shown(() => Promise.resolve({ buyerDisplay: false, readable: true }))).toBe(false);
    // What the settings facade answers over a store that fails (settings-use-cases.spec.ts).
    expect(await shown(() => Promise.resolve({ buyerDisplay: false, readable: false }))).toBe(
      'unknown',
    );
    expect(await shown(() => Promise.reject(new Error('down')))).toBe('unknown');
  });
});
