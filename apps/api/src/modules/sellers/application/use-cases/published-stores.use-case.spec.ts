import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Money, Result } from '@mondapac/shared-kernel';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { FakePayoutAccountPolicy } from '../../../../../test/support/sellers-payout-account-fakes';
import { FakeTermsPolicy } from '../../../../../test/support/sellers-terms-fakes';
import { InMemoryBuyingGate } from '../../../../../test/support/sellers-buying-gate-fakes';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { ApprovedStoreFacts } from '../../domain/published-store';
import type { AccessState } from '../../domain/seller-status';
import { minimumOrderPolicyOf } from '../../../../../test/support/dated-limits-fake';
import type { PublishedStoreRepository } from '../ports/published-store.repository';
import type { SellerAccessReader } from '../ports/seller-access-reader';
import type { SellerMarketPolicy } from '../ports/seller-market-policy';
import type {
  ApprovedSellingFacts,
  SellingFactsRepository,
} from '../ports/selling-facts.repository';
import type { StoreProfileRepository } from '../ports/store-profile.repository';
import { PublishedAboutCache } from '../store-profile/published-about-cache';
import { PublishedStoreContentReader } from '../store-profile/published-store-content';
import { MarketConfigStoreProfileLocales } from '../../infrastructure/market-config-store-profile-locales';
import {
  FakeContentSealer,
  InMemoryStoreContent,
  InMemoryStoreImages,
  MapObjectStore,
} from '../testing/in-memory-store-profile';
import { contentOf } from '../../domain/store-profile-content';
import { PublishedStoreImageRead } from './published-store-image-read.use-case';
import { PublishedStoreList } from './published-store-list.use-case';
import {
  PublishedStoreRead,
  STORE_CERTIFICATES_DEADLINE_MS,
} from './published-store-read.use-case';
import type { StoreCertificateLabels } from '../ports/store-certificate-labels';
import { PublishedStoreSellerId } from './published-store-seller-id.use-case';
import { PublishedStoreCards } from './published-store-cards.use-case';
import { PublishedStoreSlugs } from './published-store-slugs.use-case';
import { PublishedStoreSlugsSystem } from './published-store-slugs-system.use-case';
import { PublishedStoreDirectory } from './published-store-directory.use-case';
import type { StoredActivityAssignment } from '../../domain/seller-business-activities';

// The public store reads (slice 12) with in-memory ports, on both Market fixtures (AU in AUD, ZZ
// in JPY): only stores that may sell now, allow-listed fields only, sorts and pages, the minimum
// order and its currency check, and the fail-closed answers. The PostgreSQL reads are covered by
// test/db/sellers-public-stores.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, null);
const minimumOrderPolicy = minimumOrderPolicyOf(markets);
const ids = new SequenceIdGenerator(new FixedClock(Temporal.Instant.from('2026-10-10T10:00:00Z')));

const unitOfWork: UnitOfWork = {
  run<T, E>(_market: MarketContext, work: () => Promise<Result<T, E>>) {
    return work();
  },
  runOnce: () => Promise.reject(new Error('not used')),
};

describe.each([
  ['AU', 'AUD', 'Australia/Brisbane'],
  ['ZZ', 'JPY', 'Pacific/Auckland'],
] as const)('public store reads, Market %s', (code, currency, zone) => {
  const market = () => testMarketContext(code, 'default');
  const anonymous = (): CallContext => testCallContext(market(), 'anonymous');
  let stores: ApprovedStoreFacts[];
  let facts: Map<string, ApprovedSellingFacts>;
  let states: Map<string, AccessState>;
  let minimums: Map<string, Money | null>;
  let failStores: boolean;
  let identityCalls: number;
  let identityDown: boolean;
  let clock: FixedClock;
  let editedNames: Map<string, Record<string, string>>;
  let list: PublishedStoreList;
  let read: PublishedStoreRead;
  let sellerIdRead: PublishedStoreSellerId;
  let heldBy: jest.MockedFunction<StoreCertificateLabels['heldBy']>;
  let imageRead: PublishedStoreImageRead;
  let storeContent: InMemoryStoreContent;
  let storeImages: InMemoryStoreImages;
  let objectStore: MapObjectStore;
  let slugs: PublishedStoreSlugs;
  let slugsForJobs: PublishedStoreSlugsSystem;
  let cards: PublishedStoreCards;
  let directory: PublishedStoreDirectory;
  let activities: Map<string, StoredActivityAssignment>;
  let activityReads: number;

  const addStore = (
    slug: string,
    name: string,
    firstApprovedAt: string,
    options: { state?: AccessState; minimum?: Money | null; postcode?: string } = {},
  ): Id<'Seller'> => {
    const sellerId = ids.next<'Seller'>();
    stores.push({
      sellerId,
      slug,
      name,
      serviceAreaCode: 'area-1',
      operatingPostcode: options.postcode ?? null,
      operatingTimezone: zone,
      firstApprovedAt: Temporal.Instant.from(firstApprovedAt),
    });
    facts.set(sellerId, {
      hasIdentifier: true,
      operatingTimezone: zone,
      openClaimConflict: false,
      termsDueAt: null,
      payoutAccountDueAt: null,
    });
    states.set(sellerId, options.state ?? 'approved');
    if (options.minimum !== undefined) minimums.set(sellerId, options.minimum);
    return sellerId;
  };

  let buyingGate: InMemoryBuyingGate;

  beforeEach(() => {
    buyingGate = new InMemoryBuyingGate({ enforced: false });
    stores = [];
    facts = new Map();
    states = new Map();
    minimums = new Map();
    failStores = false;
    identityCalls = 0;
    identityDown = false;
    editedNames = new Map();
    clock = new FixedClock(Temporal.Instant.from('2026-10-20T00:00:00Z'));
    const publishedStores: PublishedStoreRepository = {
      approvedStores: (_market, limit) =>
        failStores ? Promise.reject(new Error('down')) : Promise.resolve(stores.slice(0, limit)),
      approvedStoreBySlug: (_market, slug) =>
        failStores
          ? Promise.reject(new Error('down'))
          : Promise.resolve(stores.find((store) => store.slug === slug) ?? null),
    };
    const sellingFacts: SellingFactsRepository = {
      approvedSellingFacts: (_market, sellerIds) =>
        Promise.resolve(
          new Map(
            sellerIds.flatMap((id) => {
              const found = facts.get(id);
              return found === undefined ? [] : [[id, found] as const];
            }),
          ),
        ),
      allowedProductTypes: () => Promise.reject(new Error('not used')),
      blogEnabled: () => Promise.reject(new Error('not used')),
      categoryProposalsAllowed: () => Promise.reject(new Error('not used')),
      aiEnabled: () => Promise.reject(new Error('not used')),
      firstApprovedAt: () => Promise.reject(new Error('not used')),
    };
    const accessReader = {
      accessOfMany: (_context: CallContext, sellerIds: readonly Id<'Seller'>[]) => {
        identityCalls += 1;
        if (identityDown) return Promise.reject(new Error('identity down'));
        return Promise.resolve(
          new Map(
            sellerIds.flatMap((id) => {
              const state = states.get(id);
              return state === undefined ? [] : [[id, state] as const];
            }),
          ),
        );
      },
    } as unknown as SellerAccessReader;
    const storeProfiles = {
      approvedMinimumOrders: (_market: MarketContext, sellerIds: readonly Id<'Seller'>[]) =>
        Promise.resolve(
          new Map(
            sellerIds.flatMap((id) =>
              minimums.has(id) ? [[id, minimums.get(id) ?? null] as const] : [],
            ),
          ),
        ),
    } as unknown as StoreProfileRepository;
    const policy = {
      businessIdentifier: () => ({ scheme: 'x', required: true, labelKey: 'x' }),
    } as unknown as SellerMarketPolicy;
    storeContent = new InMemoryStoreContent();
    storeImages = new InMemoryStoreImages();
    objectStore = new MapObjectStore();
    const publishedContent = new PublishedStoreContentReader({
      unitOfWork,
      storeContent,
      storeImages,
      contentSealer: new FakeContentSealer(),
      localesPolicy: new MarketConfigStoreProfileLocales(markets),
      aboutCache: new PublishedAboutCache(clock),
    });
    const deps = {
      unitOfWork,
      sellingFacts,
      accessReader,
      policy,
      termsPolicy: new FakeTermsPolicy(),
      payoutAccountPolicy: new FakePayoutAccountPolicy(),
      ...buyingGate.ports(),
      publishedStores,
      storeProfiles,
      minimumOrderPolicy,
      publishedContent,
      clock,
      onboardingAreas: {
        namesOf: () => Promise.resolve(new Map([['area-1', 'Area One']])),
      } as never,
      areas: {
        lookup: () =>
          Promise.resolve((postcode: string) =>
            postcode === '4000' ? { code: 'area-2', sellerOnboardingEnabled: true } : null,
          ),
      } as never,
      areaNames: {
        edited: () => Promise.resolve(editedNames),
        forget: () => undefined,
      } as never,
    };
    list = new PublishedStoreList(gate, deps);
    heldBy = jest.fn<
      ReturnType<StoreCertificateLabels['heldBy']>,
      Parameters<StoreCertificateLabels['heldBy']>
    >(() => Promise.resolve([]));
    read = new PublishedStoreRead(gate, {
      ...deps,
      localesPolicy: new MarketConfigStoreProfileLocales(markets),
      storeCertificates: { heldBy: (...args) => heldBy(...args) },
    });
    sellerIdRead = new PublishedStoreSellerId(gate, deps);
    imageRead = new PublishedStoreImageRead(gate, { ...deps, objectStore });
    slugs = new PublishedStoreSlugs(gate, deps);
    slugsForJobs = new PublishedStoreSlugsSystem(gate, deps);
    cards = new PublishedStoreCards(gate, deps);
    activities = new Map();
    activityReads = 0;
    directory = new PublishedStoreDirectory(gate, {
      ...deps,
      businessActivities: {
        find: (_market: MarketContext, sellerIds: readonly Id<'Seller'>[]) => {
          activityReads += 1;
          return Promise.resolve(
            new Map(
              sellerIds.flatMap((id) => {
                const held = activities.get(id);
                return held === undefined ? [] : [[id, held] as const];
              }),
            ),
          );
        },
      } as never,
    });
  });

  const page = async (input: Parameters<PublishedStoreList['execute']>[1] = {}) => {
    const result = await list.execute(anonymous(), input);
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };

  it('lists only stores that may sell now, by name, with the allow-listed fields', async () => {
    const zeta = addStore('zeta-foods', 'Zeta Foods', '2025-03-01T00:00:00Z', { minimum: null });
    const alpha = addStore('alpha-market', 'alpha market', '2026-01-10T00:00:00Z', {
      minimum: { amount: 3000n, currency },
    });
    addStore('gone-store', 'Gone Store', '2026-01-10T00:00:00Z', { state: 'suspended' });

    const answer = await page();

    expect(answer).toEqual({
      items: [
        {
          sellerId: alpha,
          slug: 'alpha-market',
          name: 'alpha market',
          serviceAreaCode: 'area-1',
          serviceAreaName: 'Area One',
          sellingSince: 2026,
          minimumOrder: { amount: 3000n, currency },
          logo: null,
        },
        {
          sellerId: zeta,
          slug: 'zeta-foods',
          name: 'Zeta Foods',
          serviceAreaCode: 'area-1',
          serviceAreaName: 'Area One',
          sellingSince: 2025,
          minimumOrder: null,
          logo: null,
        },
      ],
      total: 2,
      page: 1,
      pageSize: 24,
    });
  });

  it('hides a store that its tax registration closes for buying, everywhere (tax section PR 0.6)', async () => {
    const open = addStore('open-shop', 'Open Shop', '2026-01-10T00:00:00Z');
    const closed = addStore('closed-shop', 'Closed Shop', '2026-01-11T00:00:00Z');
    const settled = { by: 'register', at: clock.now() } as const;
    buyingGate.on = true;
    for (const sellerId of [open, closed]) {
      buyingGate.set(market(), sellerId, {
        registered: true,
        standing: sellerId === open ? { settled, difference: null } : null,
      });
    }
    expect((await page()).items.map(({ slug }) => slug)).toEqual(['open-shop']);
    expect(await read.execute(anonymous(), { slug: 'closed-shop' })).toMatchObject({ ok: false });
    expect(await read.execute(anonymous(), { slug: 'open-shop' })).toMatchObject({ ok: true });
  });

  it('sorts newest first and pages with a stable order', async () => {
    addStore('b-store', 'B', '2026-05-01T00:00:00Z');
    addStore('a-store', 'A', '2026-05-01T00:00:00Z');
    addStore('c-store', 'C', '2026-06-01T00:00:00Z');

    const first = await page({ sort: 'newest', pageSize: 2 });
    const second = await page({ sort: 'newest', pageSize: 2, page: 2 });

    expect(first.items.map((item) => item.slug)).toEqual(['c-store', 'a-store']);
    expect(second.items.map((item) => item.slug)).toEqual(['b-store']);
    expect(second.total).toBe(3);
  });

  it("reads the selling-since year in the seller's own zone", async () => {
    // 31 Dec 2025 23:30 UTC is already 2026 in Brisbane and Auckland.
    addStore('new-year', 'New Year', '2025-12-31T23:30:00Z');

    expect((await page()).items[0]?.sellingSince).toBe(2026);
  });

  it("leaves the minimum out when its currency is not the Market's", async () => {
    addStore('odd-store', 'Odd', '2026-01-01T00:00:00Z', {
      minimum: { amount: 100n, currency: currency === 'AUD' ? 'JPY' : 'AUD' },
    });

    const [item] = (await page()).items;

    expect(item).toBeDefined();
    expect(item && 'minimumOrder' in item).toBe(false);
  });

  it('asks identity once per 100 stores', async () => {
    for (let n = 0; n < 150; n += 1) {
      addStore(`store-${n.toString().padStart(3, '0')}`, `Store ${n}`, '2026-01-01T00:00:00Z');
    }

    const answer = await page({ pageSize: 48 });

    expect(answer.total).toBe(150);
    expect(identityCalls).toBe(2);
  });

  it('refuses a bad sort, page or page size whole', async () => {
    const result = await list.execute(anonymous(), { sort: 'price', page: 0, pageSize: 49 });

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [
          { path: 'sort', code: 'one-of' },
          { path: 'page', code: 'range' },
          { path: 'pageSize', code: 'range' },
        ],
      },
    });
  });

  it('answers sellers.unavailable when the read fails, never a partial list', async () => {
    addStore('a-store', 'A', '2026-01-01T00:00:00Z');
    failStores = true;

    expect(await list.execute(anonymous(), {})).toEqual({
      ok: false,
      error: { code: 'sellers.unavailable' },
    });
  });

  it("reuses the Market's set of selling stores for 30 seconds, then asks again", async () => {
    addStore('a-store', 'A', '2026-01-01T00:00:00Z');
    await page();
    addStore('b-store', 'B', '2026-01-01T00:00:00Z');

    expect((await page()).total).toBe(1);
    expect(identityCalls).toBe(1);

    clock.advance(Temporal.Duration.from({ seconds: 30 }));

    expect((await page()).total).toBe(2);
    expect(identityCalls).toBe(2);
  });

  it('shows no store while identity is down: the may-sell contract answers no (fail closed)', async () => {
    addStore('a-store', 'A', '2026-01-01T00:00:00Z');
    identityDown = true;

    expect((await page()).total).toBe(0);
    expect(await read.execute(anonymous(), { slug: 'a-store' })).toEqual({
      ok: false,
      error: { code: 'sellers.store-not-found' },
    });
  });

  it('names the area: the edited English name, else the configured one', async () => {
    addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z', { minimum: null });
    const named = await read.execute(anonymous(), { slug: 'alpha-market' });
    expect(named.ok && named.value.serviceAreaName).toBe('Area One');

    editedNames.set('area-1', { en: 'Greater Area One' });
    const edited = await read.execute(anonymous(), { slug: 'alpha-market' });
    expect(edited.ok && edited.value.serviceAreaName).toBe('Greater Area One');
  });

  it('reads the area from the postcode now, and keeps the stored code when none applies', async () => {
    addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z', { minimum: null, postcode: '4000' });
    addStore('beta-market', 'Beta', '2026-01-11T00:00:00Z', { minimum: null, postcode: '9999' });
    addStore('gamma-market', 'Gamma', '2026-01-12T00:00:00Z', { minimum: null });

    const code = async (slug: string) => {
      const answer = await read.execute(anonymous(), { slug });
      return answer.ok ? answer.value.serviceAreaCode : null;
    };
    expect(await code('alpha-market')).toBe('area-2');
    expect(await code('beta-market')).toBe('area-1');
    expect(await code('gamma-market')).toBe('area-1');
  });

  it('ignores an edited name in another language and gives no name for an unknown area', async () => {
    addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z', { minimum: null });
    editedNames.set('area-1', { fr: 'Zone Un' });
    const fallback = await read.execute(anonymous(), { slug: 'alpha-market' });
    expect(fallback.ok && fallback.value.serviceAreaName).toBe('Area One');

    stores[0] = { ...stores[0]!, serviceAreaCode: 'area-9' };
    const unknown = await read.execute(anonymous(), { slug: 'alpha-market' });
    expect(unknown.ok && unknown.value.serviceAreaName).toBeNull();
  });

  it('carries the area name on each list item', async () => {
    addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z', { minimum: null });
    editedNames.set('area-1', { en: 'Greater Area One' });
    const listed = await page();
    expect(listed.items.map((item) => item.serviceAreaName)).toEqual(['Greater Area One']);
  });

  it('names the live area, with its edited name, and lists it the same way', async () => {
    addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z', { minimum: null, postcode: '4000' });
    editedNames.set('area-2', { en: 'Area Two Edited' });

    const answer = await read.execute(anonymous(), { slug: 'alpha-market' });
    expect(answer.ok && answer.value.serviceAreaCode).toBe('area-2');
    expect(answer.ok && answer.value.serviceAreaName).toBe('Area Two Edited');

    const listed = await page();
    expect(listed.items.map((item) => [item.serviceAreaCode, item.serviceAreaName])).toEqual([
      ['area-2', 'Area Two Edited'],
    ]);
  });

  it('keeps an empty postcode on the stored area', async () => {
    addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z', { minimum: null, postcode: '' });
    const answer = await read.execute(anonymous(), { slug: 'alpha-market' });
    expect(answer.ok && answer.value.serviceAreaCode).toBe('area-1');
  });

  it('reads one store by its exact slug', async () => {
    const sellerId = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z', {
      minimum: null,
    });

    expect(await read.execute(anonymous(), { slug: 'alpha-market' })).toEqual(
      ok({
        sellerId,
        slug: 'alpha-market',
        name: 'Alpha',
        serviceAreaCode: 'area-1',
        serviceAreaName: 'Area One',
        sellingSince: 2026,
        minimumOrder: null,
        about: null,
        logo: null,
        banner: null,
      }),
    );
  });

  it('answers the seller id of the store, the one the follow routes take, and no personal field', async () => {
    const sellerId = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z', { minimum: null });
    const other = addStore('beta-market', 'Beta', '2026-01-11T00:00:00Z');

    const answer = await read.execute(anonymous(), { slug: 'alpha-market' });

    expect(answer).toMatchObject({ ok: true, value: { sellerId } });
    expect(answer).not.toMatchObject({ value: { sellerId: other } });
    expect(Object.keys((answer as { value: object }).value).sort()).toEqual(
      [
        'about',
        'banner',
        'logo',
        'minimumOrder',
        'name',
        'sellerId',
        'serviceAreaCode',
        'serviceAreaName',
        'sellingSince',
        'slug',
      ].sort(),
    );
  });

  it('never answers the seller id of a store that may not sell now', async () => {
    const sellerId = addStore('held-back', 'Held', '2026-01-10T00:00:00Z', { state: 'suspended' });

    const answer = await read.execute(anonymous(), { slug: 'held-back' });

    expect(
      JSON.stringify(answer, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v)),
    ).not.toContain(sellerId);
  });

  it.each([
    ['a store that may not sell', 'held-back', 'held-back'],
    ['an unknown slug', 'held-back', 'no-such-store'],
    ['a slug in another case', 'held-back', 'Held-Back'],
    ['a malformed slug', 'held-back', '../x'],
  ])('answers not found alike for %s', async (_name, stored, asked) => {
    addStore(stored, 'Held', '2026-01-10T00:00:00Z', {
      state: asked === stored ? 'suspended' : 'approved',
    });

    expect(await read.execute(anonymous(), { slug: asked })).toEqual({
      ok: false,
      error: { code: 'sellers.store-not-found' },
    });
  });

  const defaultLocale = code === 'AU' ? 'en-AU' : 'ja-JP';

  const setAbout = async (sellerId: Id<'Seller'>, text: string): Promise<void> => {
    storeContent.addProfile(market(), sellerId);
    const sealed = await new FakeContentSealer().seal(
      market(),
      sellerId,
      contentOf({ [defaultLocale]: text }),
    );
    if (!sealed.ok) throw new Error('fixture failed');
    await storeContent.publish(market(), sellerId, {
      id: ids.next<'StoreProfileRevision'>(),
      expectedRevisionNo: 0,
      ciphertext: sealed.value.ciphertext,
      schemaVersion: 1,
      contentHash: sealed.value.contentHash,
      authorAccountId: ids.next<'Account'>(),
      createdAt: Temporal.Instant.from('2026-10-20T00:00:00Z'),
    });
  };

  const setImage = async (
    sellerId: Id<'Seller'>,
    kind: 'logo' | 'banner',
    formats: readonly ('jpeg' | 'webp' | 'avif')[] = ['jpeg'],
  ): Promise<{ id: Id<'StoreImage'>; keys: string[] }> => {
    const id = ids.next<'StoreImage'>();
    const renditions = (['large', 'small'] as const).flatMap((size) =>
      formats.map((format) => ({
        size,
        format,
        objectKey: `${sellerId}/store-images/${id}/${size}${format === 'jpeg' ? '' : `-${format}`}`,
        sha256: Buffer.alloc(32),
        byteSize: 3,
        width: size === 'large' ? 512 : 128,
        height: size === 'large' ? 512 : 128,
      })),
    );
    for (const rendition of renditions) {
      await objectStore.put(
        rendition.objectKey,
        Buffer.from(
          `${id}:${rendition.size}${rendition.format === 'jpeg' ? '' : `.${rendition.format}`}`,
        ),
      );
    }
    await storeImages.replace(market(), sellerId, {
      id,
      kind,
      uploaderAccountId: ids.next<'Account'>(),
      width: 512,
      height: 512,
      uploadedBytes: 10,
      createdAt: Temporal.Instant.from('2026-10-20T00:00:00Z'),
      renditions,
    });
    return { id, keys: renditions.map((r) => r.objectKey) };
  };

  const imageOf = (slug: string, imageId: string, size = 'large') =>
    imageRead.execute(anonymous(), { slug, imageId, size });
  const NOT_FOUND = { ok: false, error: { code: 'image.not-found' } };

  it('adds the About text, logo and banner to one store, and only the logo to the list', async () => {
    const sellerId = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z', { minimum: null });
    await setAbout(sellerId, 'We bake.\nEvery day.');
    const logo = await setImage(sellerId, 'logo');
    const banner = await setImage(sellerId, 'banner');

    const one = await read.execute(anonymous(), { slug: 'alpha-market' });
    const all = await page();

    expect(one).toMatchObject({
      ok: true,
      value: {
        about: 'We bake.\nEvery day.',
        logo: { id: logo.id, width: 512, height: 512 },
        banner: { id: banner.id, width: 512, height: 512 },
      },
    });
    expect(all.items[0]).toMatchObject({ logo: { id: logo.id } });
    expect(all.items[0]).not.toHaveProperty('about');
    expect(all.items[0]).not.toHaveProperty('banner');
  });

  describe('the certificate labels of a store page', () => {
    const LABEL = { code: 'qorvane', name: 'Qorvane', description: 'Checked.' };
    const certificatesOf = async (certificates?: { locale?: string }) => {
      const answer = await read.execute(anonymous(), {
        slug: 'alpha-market',
        ...(certificates === undefined ? {} : { certificates }),
      });
      if (!answer.ok) throw new Error(answer.error.code);
      return answer.value;
    };

    it('answers them only when asked for, for the store itself', async () => {
      const sellerId = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      heldBy.mockResolvedValue([LABEL]);

      expect(await certificatesOf()).not.toHaveProperty('certifications');
      expect(heldBy).not.toHaveBeenCalled();
      expect((await certificatesOf({})).certifications).toEqual([LABEL]);
      expect(heldBy.mock.calls.map((call) => call[1])).toEqual([sellerId]);
    });

    it("asks in the buyer's language, then its base language, then the Market's default", async () => {
      addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      const { defaultLocale } = markets.get(market().marketId);

      await certificatesOf({});
      await certificatesOf({ locale: 'fa-AF' });

      expect(heldBy.mock.calls.map((call) => call[2])).toEqual([
        [defaultLocale],
        ['fa-AF', 'fa', defaultLocale],
      ]);
    });

    it('keeps the page, with null, when they cannot be read', async () => {
      addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      heldBy.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('down'));

      expect(await certificatesOf({})).toMatchObject({ name: 'Alpha', certifications: null });
      expect(await certificatesOf({})).toMatchObject({ name: 'Alpha', certifications: null });
    });

    it('does not wait for them past the deadline', async () => {
      addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      heldBy.mockReturnValue(new Promise(() => undefined));
      jest.useFakeTimers();
      try {
        const answer = certificatesOf({});
        await jest.advanceTimersByTimeAsync(STORE_CERTIFICATES_DEADLINE_MS);
        expect(await answer).toMatchObject({ name: 'Alpha', certifications: null });
      } finally {
        jest.useRealTimers();
      }
    });

    it('never asks for a store that may not sell now', async () => {
      addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z', { state: 'suspended' });

      expect(
        await read.execute(anonymous(), { slug: 'alpha-market', certificates: {} }),
      ).toMatchObject({ ok: false, error: { code: 'sellers.store-not-found' } });
      expect(heldBy).not.toHaveBeenCalled();
    });
  });

  it('shows no store page text for a store that may not sell, and no logo in the list', async () => {
    const sellerId = addStore('held-back', 'Held', '2026-01-10T00:00:00Z', { state: 'suspended' });
    await setAbout(sellerId, 'Hidden');
    await setImage(sellerId, 'logo');

    expect((await page()).items).toEqual([]);
    expect(await read.execute(anonymous(), { slug: 'held-back' })).toEqual({
      ok: false,
      error: { code: 'sellers.store-not-found' },
    });
  });

  it('answers sellers.unavailable, not a store without its text, when the content cannot be read', async () => {
    const sellerId = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
    storeContent.addProfile(market(), sellerId);
    await setImage(sellerId, 'logo');
    objectStore.objects.clear();
    storeImages.currentOf = () => Promise.reject(new Error('images down'));
    storeImages.logosOf = () => Promise.reject(new Error('images down'));

    expect(await read.execute(anonymous(), { slug: 'alpha-market' })).toEqual({
      ok: false,
      error: { code: 'sellers.unavailable' },
    });
    expect(await list.execute(anonymous(), {})).toEqual({
      ok: false,
      error: { code: 'sellers.unavailable' },
    });
  });

  describe('the public image bytes', () => {
    it('serves the current logo or banner of a store that may sell, both sizes, as JPEG', async () => {
      const sellerId = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      const logo = await setImage(sellerId, 'logo');

      const large = await imageOf('alpha-market', logo.id, 'large');
      const small = await imageOf('alpha-market', logo.id, 'small');

      expect(large).toEqual({
        ok: true,
        value: { bytes: Buffer.from(`${logo.id}:large`), contentType: 'image/jpeg' },
      });
      expect(small).toMatchObject({ ok: true, value: { bytes: Buffer.from(`${logo.id}:small`) } });
    });

    it('serves the WebP and AVIF of a size after a dot, and the JPEG when the image has none', async () => {
      const sellerId = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      const modern = await setImage(sellerId, 'logo', ['jpeg', 'webp', 'avif']);

      expect(await imageOf('alpha-market', modern.id, 'large.webp')).toEqual({
        ok: true,
        value: { bytes: Buffer.from(`${modern.id}:large.webp`), contentType: 'image/webp' },
      });
      expect(await imageOf('alpha-market', modern.id, 'small.avif')).toEqual({
        ok: true,
        value: { bytes: Buffer.from(`${modern.id}:small.avif`), contentType: 'image/avif' },
      });
      expect(await imageOf('alpha-market', modern.id, 'large.gif')).toEqual(NOT_FOUND);

      const old = await setImage(sellerId, 'banner');
      expect(await imageOf('alpha-market', old.id, 'large.webp')).toEqual({
        ok: true,
        value: { bytes: Buffer.from(`${old.id}:large`), contentType: 'image/jpeg' },
      });
    });

    it('answers one identical not-found for every other case', async () => {
      const mine = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      const theirs = addStore('beta-market', 'Beta', '2026-01-10T00:00:00Z');
      const suspended = addStore('held-back', 'Held', '2026-01-10T00:00:00Z', {
        state: 'suspended',
      });
      const first = await setImage(mine, 'logo');
      const other = await setImage(theirs, 'logo');
      const held = await setImage(suspended, 'logo');
      const second = await setImage(mine, 'logo'); // replaces `first`

      const cases = [
        await imageOf('alpha-market', first.id), // replaced
        await imageOf('alpha-market', other.id), // another store's
        await imageOf('beta-market', second.id), // the other way round
        await imageOf('held-back', held.id), // a store that may not sell
        await imageOf('no-such-store', second.id), // unknown slug
        await imageOf('Alpha-Market', second.id), // slug in another case
        await imageOf('alpha-market', 'not-an-id'), // malformed id
        await imageOf('alpha-market', second.id, 'huge'), // unknown size
        await imageOf('alpha-market', second.id, 'thumb'),
        await imageOf('alpha-market', '0199dddd-0000-7000-8000-000000000999'), // unknown id
      ];

      for (const answer of cases) expect(answer).toEqual(NOT_FOUND);
      expect(await imageOf('alpha-market', second.id)).toMatchObject({ ok: true });
    });

    it('never serves a removed image, and says not-found when the object is missing', async () => {
      const sellerId = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      const banner = await setImage(sellerId, 'banner');
      objectStore.objects.delete(banner.keys[0]!);
      expect(await imageOf('alpha-market', banner.id, 'large')).toEqual(NOT_FOUND);

      await storeImages.remove(market(), sellerId, 'banner');

      expect(await imageOf('alpha-market', banner.id, 'small')).toEqual(NOT_FOUND);
    });

    it('answers not-found, never an image, while identity is down (fail closed)', async () => {
      const sellerId = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      const logo = await setImage(sellerId, 'logo');
      identityDown = true;

      expect(await imageOf('alpha-market', logo.id)).toEqual({
        ok: false,
        error: { code: 'image.not-found' },
      });
    });
  });

  describe('the seller of a store address (for the storefront product list)', () => {
    it('declares the anonymous rule under its own name', () => {
      expect(PublishedStoreSellerId.access).toEqual({
        name: 'sellers.published-store-seller-id',
        rule: { kind: 'anonymous' },
      });
    });

    it('gives the seller that holds the exact slug while it may sell, and nothing else', async () => {
      const id = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z', { minimum: null });

      const result = await sellerIdRead.execute(anonymous(), { slug: 'alpha-market' });

      expect(result).toEqual(ok(id));
      expect(JSON.stringify(result)).not.toContain('Alpha');
    });

    it.each([
      ['a store that may not sell', 'held-back', 'held-back'],
      ['an unknown slug', 'held-back', 'no-such-store'],
      ['a slug in another case', 'held-back', 'Held-Back'],
      ['a malformed slug', 'held-back', '../x'],
      ['a too short slug', 'held-back', 'ab'],
    ])('answers null alike for %s', async (_name, stored, asked) => {
      addStore(stored, 'Held', '2026-01-10T00:00:00Z', {
        state: asked === stored ? 'suspended' : 'approved',
      });

      expect(await sellerIdRead.execute(anonymous(), { slug: asked })).toEqual(ok(null));
    });

    it('answers null while identity is down (the may-sell contract fails closed)', async () => {
      addStore('a-store', 'A', '2026-01-01T00:00:00Z');
      identityDown = true;

      expect(await sellerIdRead.execute(anonymous(), { slug: 'a-store' })).toEqual(ok(null));
    });

    it('answers sellers.unavailable when the store read fails, never a guess', async () => {
      addStore('a-store', 'A', '2026-01-01T00:00:00Z');
      failStores = true;

      expect(await sellerIdRead.execute(anonymous(), { slug: 'a-store' })).toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
    });

    it('is not for the system actor (rule anonymous)', async () => {
      addStore('a-store', 'A', '2026-01-01T00:00:00Z');

      const result = await sellerIdRead.execute(
        testCallContext(market(), 'system', 'store-system-abcd'),
        { slug: 'a-store' },
      );

      expect(result.ok).toBe(false);
    });
  });

  describe('the store addresses of sellers (for the storefront slider links)', () => {
    it('declares the anonymous rule under its own name', () => {
      expect(PublishedStoreSlugs.access).toEqual({
        name: 'sellers.published-store-slugs',
        rule: { kind: 'anonymous' },
      });
    });

    it('gives the slug of each requested seller that may sell, and leaves a suspended one out', async () => {
      const a = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      const held = addStore('held-back', 'Held', '2026-01-10T00:00:00Z', { state: 'suspended' });
      const unrequested = addStore('beta-market', 'Beta', '2026-01-10T00:00:00Z');
      const unknown = ids.next<'Seller'>();

      const result = await slugs.execute(anonymous(), { sellerIds: [a, held, unknown] });

      expect(result).toEqual(ok(new Map([[a, 'alpha-market']])));
      expect(result.ok && result.value.has(unrequested)).toBe(false);
    });

    it('answers sellers.unavailable when the store read fails, never a partial answer', async () => {
      const a = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      failStores = true;

      expect(await slugs.execute(anonymous(), { sellerIds: [a] })).toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
    });

    it('tells a job to try again while the buying rule cannot be read, and never a shorter list', async () => {
      const a = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      const job = testCallContext(market(), 'system', 'store-system-abcd');
      buyingGate.on = true;
      buyingGate.fresh = false;
      expect(await slugs.execute(anonymous(), { sellerIds: [a] })).toEqual(ok(new Map()));
      expect(await slugsForJobs.execute(job, { sellerIds: [a] })).toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
    });

    it('gives the address, name and logo of each requested store that may sell, and nothing of one that may not', async () => {
      const a = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z', { minimum: null });
      const logo = await setImage(a, 'logo');
      const bare = addStore('beta-market', 'Beta', '2026-01-10T00:00:00Z');
      const held = addStore('held-back', 'Held Secret', '2026-01-10T00:00:00Z', {
        state: 'suspended',
      });
      await setImage(held, 'logo');
      const unknown = ids.next<'Seller'>();

      const result = await cards.execute(anonymous(), { sellerIds: [a, bare, held, unknown] });

      expect(PublishedStoreCards.access).toEqual({
        name: 'sellers.published-store-cards',
        rule: { kind: 'anonymous' },
      });
      expect(result).toEqual(
        ok(
          new Map([
            [
              a,
              {
                slug: 'alpha-market',
                name: 'Alpha',
                logo: { id: logo.id, width: 512, height: 512 },
              },
            ],
            [bare, { slug: 'beta-market', name: 'Beta', logo: null }],
          ]),
        ),
      );
      expect(
        JSON.stringify(result, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v)),
      ).not.toContain('Held Secret');
    });

    it('answers an empty map for no ids and cards of the requested stores only', async () => {
      const a = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      const other = addStore('beta-market', 'Beta', '2026-01-10T00:00:00Z');

      expect(await cards.execute(anonymous(), { sellerIds: [] })).toEqual(ok(new Map()));
      const result = await cards.execute(anonymous(), { sellerIds: [a] });
      expect(result.ok && result.value.has(other)).toBe(false);
    });

    it('answers at most the first 100 requested ids', async () => {
      const first = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      const beyond = addStore('beta-market', 'Beta', '2026-01-10T00:00:00Z');
      const filler = Array.from({ length: 99 }, () => ids.next<'Seller'>());

      const result = await cards.execute(anonymous(), { sellerIds: [first, ...filler, beyond] });

      expect(result.ok && [...result.value.keys()]).toEqual([first]);
    });

    it('answers sellers.unavailable when the store read or the logo read fails, never a partial answer', async () => {
      const a = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      failStores = true;
      expect(await cards.execute(anonymous(), { sellerIds: [a] })).toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
      failStores = false;
      storeImages.logosOf = () => Promise.reject(new Error('images down'));
      expect(await cards.execute(anonymous(), { sellerIds: [a] })).toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
    });

    it('is not for the system actor (rule anonymous), for cards either', async () => {
      const a = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      const result = await cards.execute(testCallContext(market(), 'system', 'store-system-abcd'), {
        sellerIds: [a],
      });
      expect(result.ok).toBe(false);
    });

    it('is not for the system actor (rule anonymous)', async () => {
      const a = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      const result = await slugs.execute(testCallContext(market(), 'system', 'store-system-abcd'), {
        sellerIds: [a],
      });
      expect(result.ok).toBe(false);
    });
  });
  describe('the store directory (for the buyer site All stores page)', () => {
    it('declares the anonymous rule under its own name', () => {
      expect(PublishedStoreDirectory.access).toEqual({
        name: 'sellers.published-store-directory',
        rule: { kind: 'anonymous' },
      });
    });

    it('lists every store that may sell, with its logo, first approval and activities, main first', async () => {
      const a = addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z', {
        minimum: { amount: 3000n, currency },
      });
      const logo = await setImage(a, 'logo');
      const b = addStore('beta-market', 'Beta', '2026-09-01T00:00:00Z');
      const held = addStore('held-back', 'Held Secret', '2026-01-10T00:00:00Z', {
        state: 'suspended',
      });
      const main = ids.next<'BusinessActivity'>();
      const extra = ids.next<'BusinessActivity'>();
      activities.set(a, { mainActivityId: main, extraActivityIds: [extra] });
      activities.set(b, { mainActivityId: null, extraActivityIds: [extra] });
      activities.set(held, { mainActivityId: main, extraActivityIds: [] });

      const result = await directory.execute(anonymous(), {});
      if (!result.ok) throw new Error(result.error.code);

      expect(result.value.map((entry) => entry.slug).sort()).toEqual([
        'alpha-market',
        'beta-market',
      ]);
      const alpha = result.value.find((entry) => entry.sellerId === a)!;
      expect(alpha.logo).toEqual({ id: logo.id, width: 512, height: 512 });
      expect(alpha.firstApprovedAt).toEqual(Temporal.Instant.from('2026-01-10T00:00:00Z'));
      expect(alpha.activityIds).toEqual([main, extra]);
      expect(alpha.minimumOrder).toEqual({ amount: 3000n, currency });
      const beta = result.value.find((entry) => entry.sellerId === b)!;
      expect(beta.logo).toBeNull();
      expect(beta.activityIds).toEqual([extra]);
      expect(
        JSON.stringify(result, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v)),
      ).not.toContain('Held Secret');
    });

    it('reads logos and activities 100 sellers at a time, past 100 stores', async () => {
      const sellers = Array.from({ length: 101 }, (_, n) =>
        addStore(`store-${n}`, `Store ${n}`, '2026-01-10T00:00:00Z'),
      );
      const last = sellers[100]!;
      const logo = await setImage(last, 'logo');

      const result = await directory.execute(anonymous(), {});
      if (!result.ok) throw new Error(result.error.code);

      expect(result.value).toHaveLength(101);
      expect(result.value.find((entry) => entry.sellerId === last)!.logo).toEqual({
        id: logo.id,
        width: 512,
        height: 512,
      });
      expect(activityReads).toBe(2);
    });

    it('shares one read between concurrent cold requests', async () => {
      addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      const [first, second] = await Promise.all([
        directory.execute(anonymous(), {}),
        directory.execute(anonymous(), {}),
      ]);
      expect(first).toEqual(second);
      expect(activityReads).toBe(1);
    });

    it('reuses the set for 30 seconds, then reads again', async () => {
      addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      await directory.execute(anonymous(), {});
      await directory.execute(anonymous(), {});
      expect(activityReads).toBe(1);
      clock.advance(Temporal.Duration.from({ seconds: 30 }));
      await directory.execute(anonymous(), {});
      expect(activityReads).toBe(2);
    });

    it('answers no store while identity is down (fail closed) and sellers.unavailable when the read fails', async () => {
      addStore('alpha-market', 'Alpha', '2026-01-10T00:00:00Z');
      identityDown = true;
      expect(await directory.execute(anonymous(), {})).toEqual(ok([]));
      failStores = true;
      clock.advance(Temporal.Duration.from({ seconds: 31 }));
      expect(await directory.execute(anonymous(), {})).toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
    });
  });
});
