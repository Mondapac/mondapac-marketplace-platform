import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { CatalogActivitiesFacade } from '../../catalog';
import type { CertificationFacade } from '../../certification';
import type { ReviewsFacade } from '../../reviews';
import type { SellersFacade } from '../../sellers';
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
  }) =>
    new FacadeStoreDirectorySources(
      (over.sellers ?? {}) as SellersFacade,
      (over.activities ?? {}) as CatalogActivitiesFacade,
      (over.certification ?? {}) as CertificationFacade,
      (over.shipping ?? {}) as ShippingFacade,
      (over.reviews ?? {}) as ReviewsFacade,
      { settings: () => ({ locale: code === 'AU' ? 'en' : 'ja' }) } as never,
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
