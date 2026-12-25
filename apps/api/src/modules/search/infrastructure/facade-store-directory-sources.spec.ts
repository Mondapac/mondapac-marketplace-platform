import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { CatalogActivitiesFacade } from '../../catalog';
import type { CertificationFacade } from '../../certification';
import type { OrderingRankingFacade } from '../../ordering';
import type { PricingSpecialsFacade } from '../../pricing';
import type { PromotionsFacade } from '../../promotions';
import type { ReviewsFacade } from '../../reviews';
import type { SellersFacade } from '../../sellers';
import type { SettingsFacade } from '../../settings';
import type { ShippingFacade } from '../../shipping';
import { FacadeStoreDirectorySources } from './facade-store-directory-sources';

// The store directory's adapter over the owners' facades: the caller's context is passed on
// unchanged, archived activities and inactive certification types are left out, shipping's
// methods are mapped, a rating under the Market's minimum is absent, and any refusal of a source
// answers null (never a guess). Both Market fixtures.

const idOf = <K extends string>(n: number): Id<K> => {
  const parsed = parseId<K>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};

describe.each(['AU', 'ZZ'] as const)('store directory sources in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'anonymous', 'dir-anon-abcd');
  const a = idOf<'Seller'>(1);
  const b = idOf<'Seller'>(2);
  let seen: CallContext[];

  const sourcesWith = (over: {
    sellers?: Partial<SellersFacade>;
    activities?: Partial<CatalogActivitiesFacade>;
    certification?: Partial<CertificationFacade>;
    shipping?: Partial<ShippingFacade>;
    reviews?: Partial<ReviewsFacade>;
    ranking?: Partial<OrderingRankingFacade>;
    promotions?: Partial<PromotionsFacade>;
    specials?: Partial<PricingSpecialsFacade>;
    settings?: Partial<SettingsFacade>;
  }) =>
    new FacadeStoreDirectorySources(
      (over.sellers ?? {}) as SellersFacade,
      (over.activities ?? {}) as CatalogActivitiesFacade,
      (over.certification ?? {}) as CertificationFacade,
      (over.shipping ?? {}) as ShippingFacade,
      (over.reviews ?? {}) as ReviewsFacade,
      { settings: () => ({ locale: code === 'AU' ? 'en' : 'ja' }) } as never,
      (over.ranking ?? {}) as OrderingRankingFacade,
      (over.promotions ?? {}) as PromotionsFacade,
      (over.specials ?? {}) as PricingSpecialsFacade,
      (over.settings ?? {}) as SettingsFacade,
      new FixedClock(Temporal.Instant.from('2027-01-05T02:00:00Z')),
    );

  beforeEach(() => {
    seen = [];
  });

  it('keeps active activities only, under the caller context', async () => {
    const live = idOf<'BusinessActivity'>(10);
    const archived = idOf<'BusinessActivity'>(11);
    const sources = sourcesWith({
      activities: {
        businessActivityLabels: (ctx: CallContext) => {
          seen.push(ctx);
          return Promise.resolve(
            ok(
              new Map([
                [live, { code: 'grocery', name: 'Grocery', active: true }],
                [archived, { code: 'old', name: 'Old', active: false }],
              ]),
            ),
          );
        },
      },
    });

    const names = await sources.activityNames(context, [live, archived]);

    expect(names).toEqual(new Map([[live, { code: 'grocery', name: 'Grocery' }]]));
    expect(seen).toEqual([context]);
  });

  it('names the valid certification types of each seller from the active types only', async () => {
    let asked: readonly string[] = [];
    const sources = sourcesWith({
      certification: {
        certificationTypes: (ctx: CallContext, filter: { status?: string }) => {
          seen.push(ctx);
          expect(filter).toEqual({ status: 'active' });
          return Promise.resolve(
            ok([
              {
                code: 'halal',
                verificationMode: 'THIRD_PARTY_DOCUMENT',
                locales: { en: { name: 'Halal' }, ja: { name: 'ハラール' } },
              },
              {
                code: 'vegan',
                verificationMode: 'THIRD_PARTY_DOCUMENT',
                locales: { fr: { name: 'Végane' } },
              },
              // CERT-24: a self-declared type is a seller claim, never shown as checked.
              {
                code: 'local',
                verificationMode: 'SELF_DECLARATION',
                locales: { en: { name: 'Local' } },
              },
            ]),
          );
        },
        sellerValidCertificateTypes: (
          ctx: CallContext,
          _ids: readonly string[],
          codes: readonly string[],
        ) => {
          seen.push(ctx);
          asked = codes;
          return Promise.resolve(
            ok([
              { sellerId: a, validTypeCodes: ['halal', 'kosher', 'local'] },
              { sellerId: b, validTypeCodes: [] },
            ]),
          );
        },
      } as never,
    });

    const held = await sources.certifications(context, [a, b]);

    expect(asked).toEqual(['halal', 'vegan']);
    expect(held).toEqual(
      new Map([
        [a, [{ code: 'halal', name: code === 'AU' ? 'Halal' : 'ハラール' }]],
        [b, []],
      ]),
    );
    expect(seen).toEqual([context, context]);
  });

  it('answers null when certification refuses', async () => {
    const sources = sourcesWith({
      certification: {
        certificationTypes: () =>
          Promise.resolve(
            ok([
              {
                code: 'halal',
                verificationMode: 'THIRD_PARTY_DOCUMENT',
                locales: { en: { name: 'Halal' } },
              },
            ]),
          ),
        sellerValidCertificateTypes: () =>
          Promise.resolve(err({ code: 'certification.unavailable' })),
      } as never,
    });
    expect(await sources.certifications(context, [a])).toBeNull();
  });

  it('maps the methods a seller offers, counting same day closed only by the cut-off', async () => {
    const sources = sourcesWith({
      shipping: {
        deliveryAvailability: () =>
          Promise.resolve(
            ok(
              new Map([
                [
                  a,
                  {
                    methods: [
                      { method: 'pickup', available: true, reason: null },
                      { method: 'same_day', available: false, reason: 'past-cut-off' },
                      { method: 'instant', available: false, reason: 'not-offered' },
                      { method: 'courier_x', available: true, reason: null },
                    ],
                  },
                ],
              ]),
            ),
          ),
      } as never,
    });

    expect(await sources.delivery(context, [a])).toEqual(new Map([[a, ['pickup', 'same-day']]]));
  });

  it('gives a rating only at the minimum of ratings, off while reviews are off, null on a fault', async () => {
    const summaries = new Map([
      [a, { meetsMinimum: true, averageTimes100: 460, satisfiedBps: 9450, count: 20 }],
      [b, { meetsMinimum: false, averageTimes100: 500, satisfiedBps: 10000, count: 1 }],
    ]);
    const on = sourcesWith({
      reviews: {
        sellerSummary: (ctx: CallContext, sellerId: Id<'Seller'>) => {
          seen.push(ctx);
          return Promise.resolve(ok(summaries.get(sellerId)!));
        },
      } as never,
    });
    expect(await on.ratings(context, [a, b])).toEqual(
      new Map([[a, { averageTimes100: 460, satisfiedPercent: 95, count: 20 }]]),
    );
    expect(seen).toEqual([context, context]);

    const off = sourcesWith({
      reviews: {
        sellerSummary: () => Promise.resolve(err({ code: 'reviews.disabled' })),
      } as never,
    });
    expect(await off.ratings(context, [a, b])).toBe('off');

    const failing = sourcesWith({
      reviews: {
        sellerSummary: () => Promise.resolve(err({ code: 'reviews.unavailable' })),
      } as never,
    });
    expect(await failing.ratings(context, [a, b])).toBeNull();
  });

  it("reads free delivery per store in the store's own area, whole-cart or per seller", async () => {
    const c = idOf<'Seller'>(3);
    const amount = { amount: 5000n, currency: 'XXX' };
    const asked: unknown[] = [];
    const sources = sourcesWith({
      promotions: {
        freeShippingTerms: (ctx: CallContext, ask: { zoneCode: string }) => {
          seen.push(ctx);
          asked.push(ask);
          return Promise.resolve(
            ok(
              ask.zoneCode === 'north'
                ? { mode: 'whole-cart', threshold: amount }
                : ask.zoneCode === 'south'
                  ? { mode: 'per-seller', sellers: new Map([[b, amount]]) }
                  : null,
            ),
          );
        },
      } as never,
    });
    const stores = [
      { sellerId: a, serviceAreaCode: 'north' },
      { sellerId: b, serviceAreaCode: 'south' },
      { sellerId: c, serviceAreaCode: 'south' },
    ];
    expect(await sources.freeDelivery(context, stores)).toEqual(
      new Map([
        [a, amount],
        [b, amount],
      ]),
    );
    expect(asked).toEqual([
      { zoneCode: 'north', sellerIds: [a] },
      { zoneCode: 'south', sellerIds: [b, c] },
    ]);
    expect(new Set(seen)).toEqual(new Set([context]));
    // No area has free delivery: off, so the page hides the filter.
    expect(await sources.freeDelivery(context, [{ sellerId: a, serviceAreaCode: 'west' }])).toBe(
      'off',
    );
  });

  it('passes popularity, specials and store offers through; promotions off means no offers', async () => {
    const offers = [{ sellerId: a, productIds: [], needsEveryProduct: false, terms: null }];
    const on = sourcesWith({
      ranking: { sellerPopularity: () => Promise.resolve(ok(new Map([[a, 2]]))) } as never,
      specials: { offersOnSpecial: () => Promise.resolve(ok(new Set([idOf<'Offer'>(7)]))) },
      promotions: { storeOffers: () => Promise.resolve(ok(offers)) },
    });
    expect(await on.popularity(context, [a, b])).toEqual(new Map([[a, 2]]));
    expect(await on.offersOnSpecial(context)).toEqual(new Set([idOf<'Offer'>(7)]));
    expect(await on.storeOffers(context)).toEqual(offers);
    const off = sourcesWith({
      promotions: {
        storeOffers: () => Promise.resolve(err({ code: 'promotions.disabled' })),
      } as never,
    });
    expect(await off.storeOffers(context)).toEqual([]);
  });

  it('answers null for each phase 3 source that refuses or throws', async () => {
    const stores = [{ sellerId: a, serviceAreaCode: 'north' }];
    const refuse = () => Promise.resolve(err({ code: 'promotions.unavailable' }));
    const throws = () => Promise.reject(new Error('down'));
    for (const fails of [refuse, throws]) {
      const sources = sourcesWith({
        ranking: { sellerPopularity: fails } as never,
        specials: { offersOnSpecial: fails } as never,
        promotions: { storeOffers: fails, freeShippingTerms: fails } as never,
      });
      expect(await sources.popularity(context, [a])).toBeNull();
      expect(await sources.offersOnSpecial(context)).toBeNull();
      expect(await sources.storeOffers(context)).toBeNull();
      expect(await sources.freeDelivery(context, stores)).toBeNull();
    }
  });

  it('gives the open times of the stores around now, and leaves out a store without hours', async () => {
    const zone = code === 'AU' ? 'Australia/Brisbane' : 'Asia/Tokyo';
    const schedule = {
      zone,
      weekOf: 'store',
      week: [1, 2, 3, 4, 5, 6, 7].map((startDay) => ({
        startDay,
        startMinute: 540,
        lengthMinutes: 480,
      })),
      specialDays: [],
      closedDays: null,
      shortStatus: null,
      version: 1,
    };
    const sources = sourcesWith({
      settings: { orderAcceptance: () => Promise.resolve({ storeHoursEnabled: true }) } as never,
      sellers: {
        storeSchedulesOf: () =>
          Promise.resolve(
            ok(
              new Map<unknown, unknown>([
                [a, { kind: 'schedule', schedule }],
                [b, { kind: 'unreadable' }],
              ]),
            ),
          ),
      } as never,
    });
    const times = await sources.openTimes(context, [a, b]);
    if (times === null || times === 'off') throw new Error('no times');
    expect([...times.keys()]).toEqual([a]);
    const local = (at: number) =>
      Temporal.Instant.fromEpochMilliseconds(at)
        .toZonedDateTimeISO(zone)
        .toPlainDateTime()
        .toString({ smallestUnit: 'minute' });
    expect(times.get(a)!.map(({ from, to }) => [local(from), local(to)])).toEqual([
      ['2027-01-04T09:00', '2027-01-04T17:00'],
      ['2027-01-05T09:00', '2027-01-05T17:00'],
      ['2027-01-06T09:00', '2027-01-06T17:00'],
    ]);
  });

  it('reads no hours while the switch is off, and answers null when anything fails', async () => {
    const down = () => Promise.reject(new Error('down'));
    const on = () => Promise.resolve({ storeHoursEnabled: true });
    const off = () => Promise.resolve({ storeHoursEnabled: false });
    const refused = () => Promise.resolve(err({ code: 'sellers.unavailable' }));
    const answer = (orderAcceptance: unknown, storeSchedulesOf: unknown) =>
      sourcesWith({
        settings: { orderAcceptance } as never,
        sellers: { storeSchedulesOf } as never,
      }).openTimes(context, [a]);
    expect(await answer(off, down)).toBe('off');
    expect(await answer(on, down)).toBeNull();
    expect(await answer(on, refused)).toBeNull();
    expect(await answer(down, refused)).toBeNull();
    expect(await answer(() => Promise.resolve(null), refused)).toBeNull();
  });

  it('answers null for the stores when sellers refuses or throws', async () => {
    const refused = sourcesWith({
      sellers: {
        publishedStoreDirectory: () => Promise.resolve(err({ code: 'sellers.unavailable' })),
      } as never,
    });
    const thrown = sourcesWith({
      sellers: { publishedStoreDirectory: () => Promise.reject(new Error('down')) },
    });
    expect(await refused.stores(context)).toBeNull();
    expect(await thrown.stores(context)).toBeNull();
  });
});
