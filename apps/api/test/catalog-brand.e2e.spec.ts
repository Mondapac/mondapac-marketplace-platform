import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import sharp from 'sharp';
import request from 'supertest';
import { BRAND_PICKER } from '../src/modules/catalog/application/ports/brand-picker';
import { BRAND_IMAGE_STORE } from '../src/modules/catalog/application/ports/brand-image.store';
import { MemoryMegaMenuSettingsStore } from '../src/modules/storefront/application/mega-menu/memory-mega-menu-settings-store';
import { MEGA_MENU_SETTINGS_STORE } from '../src/modules/storefront/application/ports/mega-menu-settings.store';
import { SHOWCASE_REPOSITORY } from '../src/modules/storefront/application/ports/showcase.repository';
import { SLIDER_STORE } from '../src/modules/storefront/application/ports/slider.store';
import { MemorySliderStore } from '../src/modules/storefront/application/slider/memory-slider-store';
import { InMemoryShowcases } from '../src/modules/storefront/application/testing/in-memory-showcases';
import { EMPTY_SLIDER } from '../src/modules/storefront/domain/sliders';
import { BRAND_MERGE_STORE } from '../src/modules/catalog/application/ports/brand-merge.store';
import { BRAND_READER } from '../src/modules/catalog/application/ports/brand.reader';
import { BRAND_REPOSITORY } from '../src/modules/catalog/application/ports/brand.repository';
import { SELLER_ELIGIBILITY_READER } from '../src/modules/catalog/application/ports/seller-eligibility.reader';
import { UNLINKED_BRAND_NAMES_STORE } from '../src/modules/catalog/application/ports/unlinked-brand-names.store';
import { BRAND_ADMIN_STATUS } from '../src/modules/catalog/presentation/brand-admin.controller';
import { BRAND_PICK_STATUS } from '../src/modules/catalog/presentation/brand-picker.controller';
import { OWN_BRAND_STATUS } from '../src/modules/catalog/presentation/own-brand.controller';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import {
  CONTENT_LANGUAGES,
  type ContentLanguage,
} from '../src/platform/languages/content-languages';
import { MARKET_LOCALES } from '../src/platform/languages/market-locales';
import { MemoryObjectStore } from '../src/platform/storage/disk-object-store';
import { OBJECT_STORE } from '../src/platform/storage/object-store';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import {
  brandState,
  MemoryBrandImages,
  MemoryBrandMerges,
  MemoryBrands,
  MemoryUnlinkedBrandNames,
} from './support/catalog-brand-fakes';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The brand routes over HTTP (catalog brand package): the real guards, CSRF, closed bodies,
// controllers, the gate with the real role seed and the use cases; the brand store as an in-memory
// fake. Proved here, in both Market fixtures: the admin key gate (no session, no key, the Viewer
// reads but cannot edit), the admin write flow, a seller's proposal (refused without an own-brand
// product, a draft with one), and the public reads without a session.

const START = Temporal.Instant.from('2026-10-28T00:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const EDITOR = id<'Account'>(0xb801);
const VIEWER = id<'Account'>(0xb802);
const MODERATOR = id<'Account'>(0xb803);
const SELLER_OWNER = id<'Account'>(0xb804);
const SELLER = id<'Seller'>(0xb820);
const EDITOR_ROLE = id<'Role'>(0xf811);
const BRAND_A = id<'Brand'>(0xc801);
const BRAND_B = id<'Brand'>(0xc802);
const DRAFT = id<'Brand'>(0xc803);
const ARCHIVED = id<'Brand'>(0xc804);
const MISSING = id<'Brand'>(0xc8ff);

const LANGUAGES: ContentLanguage[] = (
  [
    ['en', 'English', 'English', 'ltr', 'published'],
    ['fa', 'فارسی', 'Persian', 'rtl', 'published'],
    ['ar', 'العربية', 'Arabic', 'rtl', 'draft'],
  ] as const
).map(([code, nativeName, englishName, direction, state]) => ({
  code,
  nativeName,
  englishName,
  direction,
  state,
  isDefault: code === 'en',
  writable: true,
}));

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe('brand routes over HTTP (integration)', () => {
  let app: NestExpressApplication;
  const apps = new SharedTestApps();
  let clock: FixedClock;
  let eligible: boolean;
  let languagesReadable = true;
  const brands = new MemoryBrands();
  const merges = new MemoryBrandMerges(brands);
  const sliders = new MemorySliderStore();
  const brandImages = new MemoryBrandImages();
  let unlinked = new MemoryUnlinkedBrandNames();
  let showcases = new InMemoryShowcases();
  let megaMenuSettings = new MemoryMegaMenuSettingsStore();
  const objects = new MemoryObjectStore();
  const http = () => request(app.getHttpServer());

  async function boot() {
    ({ app } = await apps.get('stubbed', {
      env: { LOG_LEVEL: 'info', API_DOCS_ENABLED: 'true' },
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(current(() => clock))
          .overrideProvider(BRAND_REPOSITORY)
          .useValue(brands)
          .overrideProvider(BRAND_READER)
          .useValue(brands)
          .overrideProvider(BRAND_PICKER)
          .useValue(brands)
          .overrideProvider(BRAND_MERGE_STORE)
          .useValue(merges)
          .overrideProvider(SLIDER_STORE)
          .useValue(sliders)
          .overrideProvider(SHOWCASE_REPOSITORY)
          .useValue(current(() => showcases))
          .overrideProvider(MEGA_MENU_SETTINGS_STORE)
          .useValue(current(() => megaMenuSettings))
          .overrideProvider(BRAND_IMAGE_STORE)
          .useValue(brandImages)
          .overrideProvider(CONTENT_LANGUAGES)
          .useValue({
            contentLanguages: () => Promise.resolve(languagesReadable ? LANGUAGES : null),
          })
          .overrideProvider(MARKET_LOCALES)
          .useValue({ writable: () => ['en', 'fa', 'ar'], published: () => ['en', 'fa'] })
          .overrideProvider(OBJECT_STORE)
          .useValue(objects)
          .overrideProvider(SELLER_ELIGIBILITY_READER)
          .useValue({ isEligible: () => Promise.resolve(eligible) })
          .overrideProvider(UNLINKED_BRAND_NAMES_STORE)
          .useValue(current(() => unlinked)),
    }));
  }

  const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);

  async function seeded(code: string) {
    await app.get(SeedRoles).execute(testCallContext(marketOf(code), 'system', 'brand-0001'), {});
    const marketId = code as AccountState['marketId'];
    const roleOf = (scope: 'platform' | 'seller', seedCode: string) =>
      [...fakes.roles.values()].find(
        (r) => r.marketId === code && r.scope === scope && r.seedCode === seedCode,
      )!.id;
    fakes.seedRole({
      id: EDITOR_ROLE,
      marketId,
      scope: 'platform',
      kind: 'custom',
      seedCode: null,
      seedVersion: null,
      sellerId: null,
      name: 'Brand editor',
      permissionKeys: ['catalog.brand.read', 'catalog.brand.edit', 'storefront.slide.read'],
      version: 1,
      createdAt: START,
    });
    let n = 0;
    const account = (
      accountId: Id<'Account'>,
      label: string,
      population: 'admin' | 'seller',
      roleId: Id<'Role'>,
    ) => {
      n += 1;
      fakes.seedAccount({
        id: accountId,
        marketId,
        population,
        email: { typed: `${label}@Example.com`, normalized: `${label}@example.com` },
        displayName: `Name ${label}`,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(0xe980 + n),
        marketId,
        accountId,
        roleId,
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
    };
    account(EDITOR, 'editor', 'admin', EDITOR_ROLE);
    account(VIEWER, 'viewer', 'admin', roleOf('platform', 'viewer'));
    account(MODERATOR, 'moderator', 'admin', roleOf('platform', 'catalogue-moderator'));
    account(SELLER_OWNER, 'owner', 'seller', roleOf('seller', 'seller-owner'));
    fakes.seedSellerAccess({
      sellerId: SELLER,
      marketId,
      origin: 'self',
      state: 'approved',
      stateChangedAt: START,
      reapplyCount: 0,
      registeredAt: START,
      version: 3,
      createdAt: START,
    });
    fakes.seedMembership({
      id: id<'SellerMembership'>(0xf801),
      marketId,
      accountId: SELLER_OWNER,
      sellerId: SELLER,
      state: 'active',
      removedAt: null,
      version: 1,
      createdAt: START,
    });
    brands.seed(brandState(BRAND_A, 'Acme Tea', { version: 1 }));
    brands.seed(brandState(BRAND_B, 'Fuji Foods'));
    brands.seed(
      brandState(DRAFT, 'Draft Brand', {
        status: 'draft',
        proposedBySellerId: id<'Seller'>(0xb8ee),
      }),
    );
    brands.seed(brandState(ARCHIVED, 'Old Brand', { status: 'archived' }));
  }

  function adminSession(code: string, account: Id<'Account'>, n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(0xf900 + n),
        marketId: code as AccountState['marketId'],
        accountId: account,
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      'x-market-id': code,
      ...panelHeaders(code, 'admin'),
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  function sellerSession(code: string) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(0xf9a0),
        marketId: code as AccountState['marketId'],
        accountId: SELLER_OWNER,
        population: 'seller',
        sellerId: SELLER,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      'x-market-id': code,
      ...panelHeaders(code, 'seller'),
      cookie: `__Host-session-seller-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  const ADMIN = '/catalog/admin/brands';

  const freshFakes = () => {
    fakes.reset();
    brands.reset();
    merges.reset();
    unlinked = new MemoryUnlinkedBrandNames();
    showcases = new InMemoryShowcases();
    megaMenuSettings = new MemoryMegaMenuSettingsStore();
    clock = new FixedClock(START);
    eligible = true;
    languagesReadable = true;
  };
  // The first start of a file also loads the application's code: it gets the hook's time, so no
  // test pays for it.
  beforeAll(async () => {
    freshFakes();
    await boot();
  });
  beforeEach(freshFakes);
  afterAll(() => apps.close());

  it('maps the refusals of the brand routes to their status', () => {
    expect(BRAND_ADMIN_STATUS).toMatchObject({
      'brand.not-found': 404,
      'brand.slug-taken': 409,
      'brand.near-duplicate': 409,
      'brand.merge-into-itself': 422,
      'conflict.stale': 409,
    });
    expect(OWN_BRAND_STATUS).toMatchObject({
      'brand.own-brand-required': 403,
      'brand.proposal-limit': 422,
      'seller.not-eligible': 403,
    });
    expect(BRAND_PICK_STATUS).toEqual({ 'validation.failed': 400, 'access.unavailable': 503 });
  });

  it('documents the brand routes in OpenAPI', async () => {
    await boot();
    const document = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
    };
    expect(document.paths[ADMIN]).toHaveProperty('get');
    expect(document.paths[ADMIN]).toHaveProperty('post');
    expect(document.paths[`${ADMIN}/{brandId}`]).toHaveProperty('put');
    expect(document.paths[`${ADMIN}/{brandId}/archive`]).toHaveProperty('post');
    expect(document.paths[`${ADMIN}/{brandId}/restore`]).toHaveProperty('post');
    expect(document.paths[`${ADMIN}/{brandId}/page`]).toHaveProperty('put');
    expect(document.paths[`${ADMIN}/languages`]).toHaveProperty('get');
    expect(document.paths[`${ADMIN}/archive-impact`]).toHaveProperty('get');
    expect(document.paths[`${ADMIN}/{brandId}/approve`]).toHaveProperty('post');
    expect(document.paths[`${ADMIN}/{brandId}/merge`]).toHaveProperty('post');
    expect(document.paths[`${ADMIN}/{brandId}/merge-impact`]).toHaveProperty('get');
    expect(document.paths[`${ADMIN}/{brandId}/similar`]).toHaveProperty('get');
    expect(document.paths[`${ADMIN}/{brandId}/merges`]).toHaveProperty('get');
    expect(document.paths[`${ADMIN}/merges/{mergeId}/undo`]).toHaveProperty('post');
    expect(document.paths[`${ADMIN}/bulk`]).toHaveProperty('post');
    expect(document.paths[`${ADMIN}/merge-queue`]).toHaveProperty('get');
    expect(document.paths[`${ADMIN}/export`]).toHaveProperty('get');
    for (const status of ['200', '400', '403', '404', '413']) {
      expect(document.paths[`${ADMIN}/export`]?.get?.responses).toHaveProperty(status);
    }
    for (const route of [ADMIN, `${ADMIN}/export`]) {
      const names = (
        document.paths[route]?.get as unknown as { parameters: { name: string }[] }
      ).parameters.map((parameter) => parameter.name);
      expect(names).toEqual(
        expect.arrayContaining(['status', 'originCountry', 'createdFrom', 'createdTo']),
      );
    }
    expect(document.paths[`${ADMIN}/merge-queue/dismiss`]).toHaveProperty('post');
    expect(document.paths['/catalog/seller/brands']).toHaveProperty('post');
    expect(document.paths['/catalog/seller/brands']).toHaveProperty('get');
    for (const route of ['/catalog/seller/brand-picker', '/catalog/admin/brand-picker']) {
      const names = (
        document.paths[route]?.get as unknown as { parameters: { name: string }[] }
      ).parameters.map((parameter) => parameter.name);
      expect(names).toEqual(expect.arrayContaining(['search', 'limit']));
    }
    expect(document.paths['/catalog/brands']).toHaveProperty('get');
    expect(document.paths['/catalog/brands/{slug}']).toHaveProperty('get');
    expect(document.paths['/catalog/brands/{slug}']?.get?.responses['200']).toMatchObject({
      content: {
        'application/json': {
          schema: {
            oneOf: [
              { $ref: '#/components/schemas/PublicBrandBody' },
              { $ref: '#/components/schemas/PublicBrandRedirectBody' },
            ],
          },
        },
      },
    });
    const create = document.paths[ADMIN]?.post?.responses;
    for (const status of ['201', '400', '403', '409']) expect(create).toHaveProperty(status);
    const schemas = (
      document as unknown as {
        components: {
          schemas: Record<string, { properties: Record<string, unknown>; required?: string[] }>;
        };
      }
    ).components.schemas;
    expect(schemas['BrandArchiveRequest']!.properties['reason']).toMatchObject({
      type: 'string',
      maxLength: 500,
      nullable: true,
    });
    expect(schemas['BrandArchiveRequest']!.required).toEqual(['version']);
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    describe('admin routes: the key gate', () => {
      it('answers 401 without a session', async () => {
        await boot();
        await seeded(code);
        await http().get(ADMIN).set({ 'x-market-id': code }).expect(401);
        await http()
          .post(ADMIN)
          .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') })
          .send({ name: 'Nope' })
          .expect(401);
      });

      it('answers 403 access.denied to an admin without the key, on a read and a write', async () => {
        await boot();
        await seeded(code);
        const moderator = adminSession(code, MODERATOR, 1);
        const read = await http().get(ADMIN).set(moderator).expect(403);
        expect(read.body).toMatchObject({ code: 'access.denied' });
        const write = await http().post(ADMIN).set(moderator).send({ name: 'Nope' }).expect(403);
        expect(write.body).toMatchObject({ code: 'access.denied' });
        expect(brands.brands.size).toBe(4);
      });

      it('lets the Viewer read and refuses every write', async () => {
        await boot();
        await seeded(code);
        const viewer = adminSession(code, VIEWER, 2);
        const list = await http().get(ADMIN).set(viewer).expect(200);
        expect(list.headers['cache-control']).toContain('no-store');
        expect((list.body as { items: unknown[] }).items).toHaveLength(4);
        const one = await http().get(`${ADMIN}/${BRAND_A}`).set(viewer).expect(200);
        expect(one.body).toMatchObject({ id: BRAND_A, name: 'Acme Tea', aliases: [] });
        await http().get(`${ADMIN}/merge-queue`).set(viewer).expect(200);

        for (const [method, path, body] of [
          ['post', ADMIN, { name: 'New Brand' }],
          ['put', `${ADMIN}/${BRAND_A}`, { name: 'Renamed', version: 1 }],
          ['post', `${ADMIN}/${BRAND_A}/archive`, { version: 1 }],
          ['post', `${ADMIN}/${DRAFT}/approve`, { version: 1 }],
          ['post', `${ADMIN}/${BRAND_A}/merge`, { sourceBrandIds: [BRAND_B] }],
          ['post', `${ADMIN}/merge-queue/dismiss`, { groupKey: 'x' }],
          ['post', `${ADMIN}/bulk`, { action: 'approve', items: [{ id: DRAFT, version: 1 }] }],
        ] as const) {
          const refused = await http()[method](path).set(viewer).send(body).expect(403);
          expect(refused.body).toMatchObject({ code: 'access.denied' });
        }
        expect(brands.brands.get(BRAND_A)).toMatchObject({ name: 'Acme Tea', status: 'active' });
        expect(brands.brands.size).toBe(4);
      });

      it('needs the CSRF token on a write', async () => {
        await boot();
        await seeded(code);
        const editor = adminSession(code, EDITOR, 3);
        const withoutCsrf: Record<string, string> = { ...editor };
        delete withoutCsrf['x-csrf-token'];
        await http().post(ADMIN).set(withoutCsrf).send({ name: 'No Csrf' }).expect(403);
        expect(brands.brands.size).toBe(4);
      });
    });

    describe('admin routes: the export', () => {
      it('exports the filtered list or the selected ids under the read key', async () => {
        await boot();
        await seeded(code);
        const moderator = adminSession(code, MODERATOR, 11);
        const denied = await http().get(`${ADMIN}/export`).set(moderator).expect(403);
        expect(denied.body).toMatchObject({ code: 'access.denied' });

        const viewer = adminSession(code, VIEWER, 12);
        const csv = await http()
          .get(`${ADMIN}/export?status=active&sort=name&direction=asc&columns=id`)
          .set(viewer)
          .expect(200);
        expect(csv.headers['content-type']).toContain('text/csv');
        expect(csv.headers['content-disposition']).toBe(
          'attachment; filename="brands-2026-10-28.csv"',
        );
        expect(csv.headers['cache-control']).toContain('no-store');
        expect(csv.headers['x-content-type-options']).toBe('nosniff');
        const lines = csv.text
          .replace(/^\uFEFF/, '')
          .trimEnd()
          .split('\r\n');
        expect(lines[0]).toBe('Brand,Slug,Status,Origin country,Last changed,Brand id');
        expect(lines.slice(1).map((line) => line.split(',')[0])).toEqual([
          'Acme Tea',
          'Fuji Foods',
        ]);

        const picked = await http()
          .get(`${ADMIN}/export?ids=${ARCHIVED},${DRAFT}`)
          .set(viewer)
          .expect(200);
        expect(
          picked.text
            .replace(/^\uFEFF/, '')
            .trimEnd()
            .split('\r\n')
            .slice(1)
            .map((line) => line.split(',')[0]),
        ).toEqual(['Old Brand', 'Draft Brand']);

        const FORMULA = id<'Brand'>(0xc820);
        brands.seed(brandState(FORMULA, '=1+1 Foods'));
        const formula = await http().get(`${ADMIN}/export?ids=${FORMULA}`).set(viewer).expect(200);
        expect(
          formula.text
            .replace(/^\uFEFF/, '')
            .split('\r\n')[1]
            ?.split(',')[0],
        ).toBe("'=1+1 Foods");

        const xlsx = await http().get(`${ADMIN}/export?format=xlsx&q=acme`).set(viewer).expect(200);
        expect(xlsx.headers['content-type']).toContain('spreadsheetml');

        const missing = await http()
          .get(`${ADMIN}/export?ids=${BRAND_A},${MISSING}`)
          .set(viewer)
          .expect(404);
        expect(missing.body).toMatchObject({ code: 'brand.not-found' });
        const control = await http().get(`${ADMIN}/export?q=a%07b`).set(viewer).expect(400);
        expect(control.body).toMatchObject({ code: 'validation.failed' });
        await http().get(`${ADMIN}/export?page=2`).set(viewer).expect(400);
        await http().get(`${ADMIN}/export?format=pdf`).set(viewer).expect(400);
      });
    });

    describe('admin routes: the list filters', () => {
      it('filters the list and the export by origin country and creation time', async () => {
        await boot();
        await seeded(code);
        brands.seed(brandState(BRAND_A, 'Acme Tea', { originCountry: 'AU' }));
        brands.seed(
          brandState(BRAND_B, 'Fuji Foods', {
            originCountry: 'JP',
            createdAt: START.add({ hours: 24 }),
          }),
        );
        const viewer = adminSession(code, VIEWER, 13);
        type Body = { items: { id: string }[]; total: number | null };
        const listed = async (query: string) =>
          ((await http().get(`${ADMIN}?${query}`).set(viewer).expect(200)).body as Body).items.map(
            (b) => b.id,
          );
        expect(await listed('originCountry=JP')).toEqual([BRAND_B]);
        // createdFrom is inclusive, createdTo exclusive; offsets are read as instants.
        const from = encodeURIComponent('2026-10-29T10:00:00+10:00');
        expect(await listed(`createdFrom=${from}`)).toEqual([BRAND_B]);
        expect(await listed(`createdTo=${from}`)).toEqual([BRAND_A, DRAFT, ARCHIVED]);
        expect(await listed(`status=active&originCountry=AU&createdTo=${from}`)).toEqual([BRAND_A]);
        const counted = (
          await http().get(`${ADMIN}?originCountry=AU&page=1&pageSize=10`).set(viewer).expect(200)
        ).body as Body;
        expect(counted.total).toBe(1);

        const csv = await http()
          .get(`${ADMIN}/export?originCountry=JP&createdFrom=${from}`)
          .set(viewer)
          .expect(200);
        expect(
          csv.text
            .replace(/^\uFEFF/, '')
            .trimEnd()
            .split('\r\n')
            .slice(1)
            .map((line) => line.split(',')[0]),
        ).toEqual(['Fuji Foods']);

        for (const query of [
          'originCountry=jp',
          'originCountry=J%07',
          'originCountry=JP&originCountry=AU',
          'createdFrom=2026-10-29',
          'createdTo=2026-10-29T00:00:00Z%00',
          `createdFrom=${from}&createdTo=${from}`,
          'status=bogus',
        ]) {
          for (const path of [ADMIN, `${ADMIN}/export`]) {
            const refused = await http().get(`${path}?${query}`).set(viewer).expect(400);
            expect(refused.body).toMatchObject({ code: 'validation.failed' });
          }
        }
      });
    });

    describe('admin routes: the write flow', () => {
      it('lists with a filter and a search, and reads one with its aliases and count', async () => {
        await boot();
        await seeded(code);
        brands.seedAlias(BRAND_A, 'Acme Co');
        brands.productCounts.set(`${code}:${BRAND_A}`, 3);
        const editor = adminSession(code, EDITOR, 4);
        const drafts = await http().get(`${ADMIN}?status=draft`).set(editor).expect(200);
        expect((drafts.body as { items: { id: string }[] }).items.map((b) => b.id)).toEqual([
          DRAFT,
        ]);
        const search = await http().get(`${ADMIN}?search=acme%20co`).set(editor).expect(200);
        expect((search.body as { items: { id: string }[] }).items.map((b) => b.id)).toEqual([
          BRAND_A,
        ]);
        const one = await http().get(`${ADMIN}/${BRAND_A}`).set(editor).expect(200);
        expect(one.body).toMatchObject({ aliases: ['Acme Co'], productCount: 3 });
        await http().get(`${ADMIN}/${MISSING}`).set(editor).expect(404);
        await http().get(`${ADMIN}?status=bogus`).set(editor).expect(400);
        // The numbered read over HTTP: page numbers arrive as text and become numbers; each row
        // names its actions; the cursor read and the page keys do not mix.
        const paged = await http()
          .get(`${ADMIN}?page=1&pageSize=1&sort=name&direction=desc&q=acme`)
          .set(editor)
          .expect(200);
        expect(paged.body).toMatchObject({ page: 1, pageSize: 1, paging: 'pages', total: 1 });
        const row = (paged.body as { items: { actions: string[] }[] }).items[0]!;
        expect(row.actions).toContain('edit');
        await http().get(`${ADMIN}?paging=prev-next&pageSize=1`).set(editor).expect(200);
        await http().get(`${ADMIN}?page=abc`).set(editor).expect(400);
        await http().get(`${ADMIN}?limit=1&page=2`).set(editor).expect(400);
        const legacy = await http().get(`${ADMIN}?limit=1`).set(editor).expect(200);
        expect(legacy.body).toMatchObject({ pageSize: 1, total: null });
        // The cursor walk of the current panel: each `nextAfterId` is fed back as `afterId`, and the
        // walk meets the same rows, in the same order, as the numbered read.
        type Body = { items: { id: string }[]; nextAfterId: string | null; hasNext: boolean };
        const walked: string[] = [];
        let after: string | null = null;
        for (let step = 0; step < 20; step += 1) {
          const url: string =
            after === null ? `${ADMIN}?limit=1` : `${ADMIN}?limit=1&afterId=${after}`;
          const body = (await http().get(url).set(editor).expect(200)).body as Body;
          walked.push(...body.items.map((b) => b.id));
          after = body.nextAfterId;
          if (after === null) break;
        }
        const all = (await http().get(`${ADMIN}?pageSize=100`).set(editor).expect(200))
          .body as Body;
        expect(walked).toEqual(all.items.map((b) => b.id));
        // On the default order a page read names the cursor of its next page; on another order it
        // does not; past the end the page is empty with the total still shown.
        const first = (await http().get(`${ADMIN}?pageSize=1`).set(editor).expect(200))
          .body as Body;
        expect(first.nextAfterId).toBe(first.items[0]!.id);
        const byStatus = (
          await http().get(`${ADMIN}?pageSize=1&sort=status`).set(editor).expect(200)
        ).body as Body;
        expect(byStatus.nextAfterId).toBeNull();
        const past = (await http().get(`${ADMIN}?page=100`).set(editor).expect(200)).body as Body;
        expect(past).toMatchObject({ items: [], hasNext: false, nextAfterId: null });
        await http().get(`${ADMIN}?pageSize=101`).set(editor).expect(400);
        await http().get(`${ADMIN}?page=40001`).set(editor).expect(400);
        await http().get(`${ADMIN}?afterId=${BRAND_A}&direction=desc`).set(editor).expect(400);
      });

      it('creates an active brand, refuses a look-alike and a taken slug, edits and archives it', async () => {
        await boot();
        await seeded(code);
        const editor = adminSession(code, EDITOR, 5);
        const created = await http()
          .post(ADMIN)
          .set(editor)
          .send({ name: 'Nori House', originCountry: 'JP' })
          .expect(201);
        expect(created.body).toMatchObject({
          brand: { name: 'Nori House', slug: 'nori-house', status: 'active', originCountry: 'JP' },
        });
        const createdId = (created.body as { brand: { id: string } }).brand.id;

        const twin = await http().post(ADMIN).set(editor).send({ name: 'NORI HOUSE!' }).expect(409);
        expect(twin.body).toMatchObject({ code: 'brand.near-duplicate' });
        const taken = await http()
          .post(ADMIN)
          .set(editor)
          .send({ name: 'Different Name', slug: 'nori-house' })
          .expect(409);
        expect(taken.body).toMatchObject({ code: 'brand.slug-taken' });
        await http().post(ADMIN).set(editor).send({ name: '' }).expect(400);
        const unknown = await http()
          .post(ADMIN)
          .set(editor)
          .send({ name: 'Extra Field', status: 'draft' })
          .expect(400);
        expect(unknown.body).toMatchObject({ code: 'validation.failed' });

        const edited = await http()
          .put(`${ADMIN}/${createdId}`)
          .set(editor)
          .send({ name: 'Nori House Ltd', summary: 'Seaweed', version: 1 })
          .expect(200);
        expect(edited.body).toMatchObject({
          brand: { name: 'Nori House Ltd', summary: 'Seaweed', version: 2 },
        });
        const stale = await http()
          .put(`${ADMIN}/${createdId}`)
          .set(editor)
          .send({ name: 'Again', version: 1 })
          .expect(409);
        expect(stale.body).toMatchObject({ code: 'conflict.stale' });

        const archived = await http()
          .post(`${ADMIN}/${createdId}/archive`)
          .set(editor)
          .send({ version: 2 })
          .expect(200);
        expect(archived.body).toMatchObject({ brand: { status: 'archived' } });
        await http()
          .post(`${ADMIN}/${createdId}/archive`)
          .set(editor)
          .send({ version: 3 })
          .expect(409);
      });

      it('turns a proposal down with an optional reason and refuses a bad one', async () => {
        await boot();
        await seeded(code);
        const editor = adminSession(code, EDITOR, 11);
        for (const [reason, problem] of [
          ['x'.repeat(501), 'too-long'],
          ['Bad\u0000reason', 'chars'],
          ['Line one\r\nLine two', 'chars'],
          [7, 'type'],
        ] as const) {
          const refused = await http()
            .post(`${ADMIN}/${DRAFT}/archive`)
            .set(editor)
            .send({ version: 1, reason })
            .expect(400);
          expect(refused.body).toMatchObject({
            code: 'validation.failed',
            details: { fields: [{ path: 'reason', code: problem }] },
          });
        }
        expect(brands.brands.get(DRAFT)).toMatchObject({ status: 'draft', archiveReason: null });

        const archived = await http()
          .post(`${ADMIN}/${DRAFT}/archive`)
          .set(editor)
          .send({ version: 1, reason: ' Already listed as Acme Tea. ' })
          .expect(200);
        expect(archived.body).toMatchObject({ brand: { status: 'archived', version: 2 } });
        expect(brands.brands.get(DRAFT)).toMatchObject({
          status: 'archived',
          archiveReason: 'Already listed as Acme Tea.',
        });

        const blank = await http()
          .post(`${ADMIN}/${BRAND_B}/archive`)
          .set(editor)
          .send({ version: 1, reason: '' })
          .expect(200);
        expect(blank.body).toMatchObject({ brand: { status: 'archived' } });
        expect(brands.brands.get(BRAND_B)).toMatchObject({ archiveReason: null });
      });

      it('asks about the products of an archived brand, frees its spellings and restores it', async () => {
        await boot();
        await seeded(code);
        brands.productCounts.set(`${code}:${BRAND_B}`, 14);
        brands.sellerCounts.set(`${code}:${BRAND_B}`, 3);
        brands.seedAlias(BRAND_B, 'Bee Spelling');
        const editor = adminSession(code, EDITOR, 14);
        const viewer = adminSession(code, VIEWER, 15);

        const impact = await http()
          .get(`${ADMIN}/archive-impact`)
          .query({ brandIds: `${BRAND_B},${DRAFT}` })
          .set(viewer)
          .expect(200);
        expect(impact.headers['cache-control']).toContain('no-store');
        expect(impact.body).toEqual({
          brands: [
            { id: BRAND_B, products: 14, sellers: 3 },
            { id: DRAFT, products: 0, sellers: 0 },
          ],
          totals: { products: 14, sellers: 3 },
        });
        await http().get(`${ADMIN}/archive-impact`).set(viewer).expect(400);

        const asked = await http()
          .post(`${ADMIN}/${BRAND_B}/archive`)
          .set(editor)
          .send({ version: 1 })
          .expect(409);
        expect(asked.body).toMatchObject({
          code: 'brand.products-choice-required',
          details: { products: 14, sellers: 3 },
        });
        const archived = await http()
          .post(`${ADMIN}/${BRAND_B}/archive`)
          .set(editor)
          .send({ version: 1, products: 'unlink' })
          .expect(200);
        expect(archived.body).toMatchObject({
          brand: { status: 'archived' },
          productsUnlinked: 14,
          spellingsFreed: 1,
        });
        const detail = await http().get(`${ADMIN}/${BRAND_B}`).set(viewer).expect(200);
        expect(detail.body).toMatchObject({ aliases: [], archivedAliases: ['Bee Spelling'] });
        const list = await http().get(`${ADMIN}?ids=${BRAND_B}`).set(editor).expect(200);
        expect((list.body as { items: { actions: string[] }[] }).items[0]!.actions).toEqual([
          'restore',
        ]);

        // Another brand took the spelling meanwhile: the refusal names it.
        brands.seedAlias(BRAND_A, 'bee spelling');
        const taken = await http()
          .post(`${ADMIN}/${BRAND_B}/restore`)
          .set(editor)
          .send({ version: 2 })
          .expect(409);
        expect(taken.body).toMatchObject({
          code: 'brand.alias-taken',
          details: { alias: 'Bee Spelling', brands: [{ id: BRAND_A }] },
        });
        brands.aliases.delete('bee spelling');

        await http()
          .post(`${ADMIN}/${BRAND_B}/restore`)
          .set(viewer)
          .send({ version: 2 })
          .expect(403);
        const restored = await http()
          .post(`${ADMIN}/${BRAND_B}/restore`)
          .set(editor)
          .send({ version: 2 })
          .expect(200);
        expect(restored.body).toMatchObject({
          brand: { status: 'active', version: 3 },
          spellingsBack: 1,
          unlinked: { products: 14, names: 1 },
        });
        const again = await http()
          .post(`${ADMIN}/${BRAND_B}/restore`)
          .set(editor)
          .send({ version: 3 })
          .expect(409);
        expect(again.body).toMatchObject({ code: 'brand.not-archived' });
      });

      it('lists the active brands similar to a proposal, with the read key only', async () => {
        await boot();
        await seeded(code);
        const nearest = id<'Brand'>(0xc811);
        const byAlias = id<'Brand'>(0xc812);
        const name = 'Zembla Tea';
        brands.seed(brandState(DRAFT, name, { status: 'draft', proposedBySellerId: SELLER }));
        brands.seed(brandState(nearest, `${name}s`));
        brands.seed(brandState(byAlias, 'Qqqq'));
        brands.seedAlias(byAlias, `The ${name}`);
        brands.productCounts.set(`${code}:${nearest}`, 36);
        const viewer = adminSession(code, VIEWER, 16);

        const answer = await http().get(`${ADMIN}/${DRAFT}/similar`).set(viewer).expect(200);
        expect(answer.headers['cache-control']).toContain('no-store');
        const { items, total } = answer.body as { items: { id: string }[]; total: number };
        expect(total).toBe(items.length);
        expect(items[0]).toEqual({
          id: nearest,
          slug: brands.brands.get(nearest)!.slug,
          name: `${name}s`,
          logoImageId: null,
          logoAlt: null,
          productCount: 36,
          similarity: 'close-spelling',
          lettersApart: 1,
          matchedAlias: null,
        });
        expect(items.find((item) => item.id === byAlias)).toMatchObject({
          similarity: 'one-word',
          lettersApart: null,
          matchedAlias: `The ${name}`,
        });
        const list = await http().get(`${ADMIN}?ids=${DRAFT}`).set(viewer).expect(200);
        expect((list.body as { items: unknown[] }).items[0]).toMatchObject({
          similar: { id: nearest, name: `${name}s`, others: total - 1 },
        });

        await http().get(`${ADMIN}/${MISSING}/similar`).set(viewer).expect(404);
        await http().get(`${ADMIN}/nope/similar`).set(viewer).expect(404);
        await http()
          .get(`${ADMIN}/${DRAFT}/similar`)
          .set(adminSession(code, MODERATOR, 17))
          .expect(403);
        await http().get(`${ADMIN}/${DRAFT}/similar`).set({ 'x-market-id': code }).expect(401);
      });

      it('runs a bulk action row by row: done, skipped, and the audit trail per row', async () => {
        await boot();
        await seeded(code);
        const editor = adminSession(code, EDITOR, 6);
        const answer = await http()
          .post(`${ADMIN}/bulk`)
          .set(editor)
          .send({
            action: 'approve',
            items: [
              { id: DRAFT, version: 1 },
              { id: BRAND_A, version: 1 },
              { id: MISSING, version: 1 },
            ],
          })
          .expect(200);
        expect(answer.body).toMatchObject({
          action: 'approve',
          counts: { done: 1, skipped: 2, failed: 0 },
          results: [
            { id: DRAFT, outcome: 'done' },
            { id: BRAND_A, outcome: 'skipped', reason: 'brand.not-draft' },
            { id: MISSING, outcome: 'skipped', reason: 'brand.not-found' },
          ],
        });
        expect(brands.brands.get(DRAFT)!.status).toBe('active');
        const bad = await http()
          .post(`${ADMIN}/bulk`)
          .set(editor)
          .send({ action: 'approve', items: [] })
          .expect(400);
        expect(bad.body).toMatchObject({ code: 'validation.failed' });
        const tooMany = await http()
          .post(`${ADMIN}/bulk`)
          .set(editor)
          .send({
            action: 'archive',
            items: Array.from({ length: 51 }, (_, n) => ({
              id: id<'Brand'>(0xd000 + n),
              version: 1,
            })),
          })
          .expect(413);
        expect(tooMany.body).toMatchObject({ code: 'batch.too-large' });
      });

      it('lists the counts, the switches and the sort by products', async () => {
        await boot();
        await seeded(code);
        brands.productCounts.set(`${code}:${BRAND_B}`, 4);
        brands.sellerCounts.set(`${code}:${BRAND_B}`, 2);
        brands.seedAlias(BRAND_B, 'Fuji');
        const viewer = adminSession(code, VIEWER, 2);
        const sorted = await http()
          .get(`${ADMIN}?sort=products&direction=desc&pageSize=10`)
          .set(viewer)
          .expect(200);
        const rows = (sorted.body as { items: { id: string; productCount: number }[] }).items;
        expect(rows[0]).toMatchObject({
          id: BRAND_B,
          productCount: 4,
          sellerCount: 2,
          aliasCount: 1,
        });
        const proposed = await http()
          .get(`${ADMIN}?onlyProposedBySellers=true`)
          .set(viewer)
          .expect(200);
        expect((proposed.body as { items: { id: string }[] }).items.map((row) => row.id)).toEqual([
          DRAFT,
        ]);
        await http().get(`${ADMIN}?onlyWithoutLogo=maybe`).set(viewer).expect(400);
      });

      it('approves a proposal once, making it active', async () => {
        await boot();
        await seeded(code);
        const editor = adminSession(code, EDITOR, 6);
        const approved = await http()
          .post(`${ADMIN}/${DRAFT}/approve`)
          .set(editor)
          .send({ version: 1 })
          .expect(200);
        expect(approved.body).toMatchObject({ brand: { id: DRAFT, status: 'active' } });
        const again = await http()
          .post(`${ADMIN}/${DRAFT}/approve`)
          .set(editor)
          .send({ version: 2 })
          .expect(409);
        expect(again.body).toMatchObject({ code: 'brand.not-draft' });
      });

      it('merges brands: aliases and products move, the source is archived; refuses a bad target', async () => {
        await boot();
        await seeded(code);
        brands.seedAlias(BRAND_B, 'Fuji');
        brands.productCounts.set(`${code}:${BRAND_B}`, 2);
        const editor = adminSession(code, EDITOR, 7);
        const itself = await http()
          .post(`${ADMIN}/${BRAND_A}/merge`)
          .set(editor)
          .send({ sourceBrandIds: [BRAND_A] })
          .expect(422);
        expect(itself.body).toMatchObject({ code: 'brand.merge-into-itself' });
        const notActive = await http()
          .post(`${ADMIN}/${ARCHIVED}/merge`)
          .set(editor)
          .send({ sourceBrandIds: [BRAND_A] })
          .expect(409);
        expect(notActive.body).toMatchObject({ code: 'brand.merge-target-not-active' });

        const merged = await http()
          .post(`${ADMIN}/${BRAND_A}/merge`)
          .set(editor)
          .send({ sourceBrandIds: [BRAND_B], aliases: ['Acme Tea Co'] })
          .expect(200);
        expect(merged.body).toMatchObject({
          brand: { id: BRAND_A },
          merged: [{ brandId: BRAND_B, productsMoved: 2 }],
        });
        expect(brands.brands.get(BRAND_B)).toMatchObject({
          status: 'archived',
          mergedIntoId: BRAND_A,
        });
        expect(brands.productCounts.get(`${code}:${BRAND_A}`)).toBe(2);
        const detail = await http().get(`${ADMIN}/${BRAND_A}`).set(editor).expect(200);
        expect((detail.body as { aliases: string[] }).aliases).toEqual(
          expect.arrayContaining(['Fuji', 'Fuji Foods', 'Acme Tea Co']),
        );
      });

      it('shows a merge impact, lists the merge record and undoes it within 30 days', async () => {
        await boot();
        await seeded(code);
        brands.productCounts.set(`${code}:${BRAND_B}`, 3);
        const editor = adminSession(code, EDITOR, 8);
        const viewer = adminSession(code, VIEWER, 9);

        // PR 2.2: storefront answers through catalog's registry which content names the source.
        const sliderId = id<'StorefrontSlider'>(code === 'AU' ? 0xc8a1 : 0xc8a2);
        await sliders.create(
          marketOf(code),
          { id: sliderId, name: 'Home top' },
          {
            version: 1,
            kind: 'draft',
            restoredFrom: null,
            changedAt: START,
            changedBy: EDITOR,
            document: {
              ...EMPTY_SLIDER,
              display: { ...EMPTY_SLIDER.display, seeAll: { kind: 'brand', id: BRAND_B } },
            },
          },
        );
        const impact = await http()
          .get(`${ADMIN}/${BRAND_A}/merge-impact`)
          .query({ sourceBrandIds: BRAND_B })
          .set(editor)
          .expect(200);
        expect(impact.headers['cache-control']).toContain('no-store');
        expect(impact.body).toMatchObject({
          undoDays: 30,
          sources: [
            {
              id: BRAND_B,
              products: 3,
              refusal: null,
              repeat: false,
              content: {
                sliderCount: 1,
                sliders: [{ id: sliderId, name: 'Home top' }],
                showcaseCount: 0,
                showcases: [],
                menuPage: false,
              },
            },
          ],
          totals: { content: { sliders: 1, showcases: 0, menuPages: 0 } },
        });
        // An admin with catalog.brand.read but not storefront.slide.read gets the count alone.
        const counted = await http()
          .get(`${ADMIN}/${BRAND_A}/merge-impact`)
          .query({ sourceBrandIds: BRAND_B })
          .set(viewer)
          .expect(200);
        expect(counted.body).toMatchObject({
          sources: [{ content: { sliderCount: 1, sliders: [] } }],
          totals: { content: { sliders: 1 } },
        });
        expect(JSON.stringify(counted.body)).not.toContain('Home top');
        expect(JSON.stringify(counted.body)).not.toContain(sliderId);
        await http()
          .get(`${ADMIN}/${BRAND_A}/merge-impact`)
          .query({ sourceBrandIds: 'not-an-id' })
          .set(viewer)
          .expect(400);

        const merged = await http()
          .post(`${ADMIN}/${BRAND_A}/merge`)
          .set(editor)
          .send({ sourceBrandIds: [BRAND_B] })
          .expect(200);
        const { mergeId } = (merged.body as { merged: { mergeId: string }[] }).merged[0]!;
        expect(brands.productCounts.get(`${code}:${BRAND_A}`)).toBe(3);

        // The public page of the merged brand says where it went, and nothing else.
        const moved = await http()
          .get('/catalog/brands/fuji-foods')
          .set({ 'x-market-id': code })
          .expect(200);
        expect(moved.headers['cache-control']).toContain('no-store');
        expect(moved.body).toEqual({ redirectTo: 'acme-tea', permanent: false });

        const list = await http().get(`${ADMIN}/${BRAND_A}/merges`).set(viewer).expect(200);
        expect(list.body).toMatchObject({
          items: [{ mergeId, role: 'target', canUndo: true, undoneAt: null }],
        });

        const refused = await http()
          .post(`${ADMIN}/merges/${mergeId}/undo`)
          .set(viewer)
          .send({})
          .expect(403);
        expect(refused.body).toMatchObject({ code: 'access.denied' });

        const undone = await http()
          .post(`${ADMIN}/merges/${mergeId}/undo`)
          .set(editor)
          .send({})
          .expect(200);
        expect(undone.body).toMatchObject({ productsBack: 3, productsKept: 0 });
        expect(brands.brands.get(BRAND_B)).toMatchObject({ status: 'active', mergedIntoId: null });
        expect(brands.productCounts.get(`${code}:${BRAND_B}`)).toBe(3);

        const again = await http()
          .post(`${ADMIN}/merges/${mergeId}/undo`)
          .set(editor)
          .send({})
          .expect(409);
        expect(again.body).toMatchObject({ code: 'brand-merge.already-undone' });
        const missing = await http()
          .post(`${ADMIN}/merges/${BRAND_A}/undo`)
          .set(editor)
          .send({})
          .expect(404);
        expect(missing.body).toMatchObject({ code: 'brand-merge.not-found' });
        await http()
          .post(`${ADMIN}/merges/${mergeId}/undo`)
          .set(editor)
          .send({ extra: true })
          .expect(400);
      });

      it('lists the merge queue and settles a group as kept separate', async () => {
        await boot();
        await seeded(code);
        brands.candidates.push(
          { groupKey: 'acmetea', brandId: BRAND_A, status: 'open' },
          { groupKey: 'acmetea', brandId: BRAND_B, status: 'open' },
        );
        brands.sellerCounts.set(`${code}:${BRAND_A}`, 2);
        const editor = adminSession(code, EDITOR, 8);
        const queue = await http().get(`${ADMIN}/merge-queue`).set(editor).expect(200);
        expect(queue.body).toMatchObject({
          groups: [
            {
              groupKey: 'acmetea',
              brands: [
                { id: BRAND_A, sellerCount: 2 },
                { id: BRAND_B, sellerCount: 0 },
              ],
            },
          ],
        });
        const dismissed = await http()
          .post(`${ADMIN}/merge-queue/dismiss`)
          .set(editor)
          .send({ groupKey: 'acmetea' })
          .expect(200);
        expect(dismissed.body).toEqual({ resolved: 2 });
        const after = await http().get(`${ADMIN}/merge-queue`).set(editor).expect(200);
        expect(after.body).toEqual({ groups: [] });
        await http()
          .post(`${ADMIN}/merge-queue/dismiss`)
          .set(editor)
          .send({ groupKey: 'acmetea' })
          .expect(404);
      });
    });

    describe('admin routes: the brand page', () => {
      const png = (width: number, height: number) =>
        sharp({
          create: { width, height, channels: 4, background: { r: 200, g: 40, b: 40, alpha: 0.5 } },
        })
          .png()
          .toBuffer();

      it('uploads a logo, saves it on a brand, reads the page and serves the picture publicly', async () => {
        await boot();
        await seeded(code);
        const editor = adminSession(code, EDITOR, 21);
        const image = (await png(300, 150)).toString('base64');
        const uploaded = await http()
          .post(`${ADMIN}/images`)
          .set(editor)
          .send({ slot: 'logo', image })
          .expect(201);
        const picture = (
          uploaded.body as {
            picture: {
              imageId: string;
              width: number;
              sizes: Record<string, Record<string, string>>;
            };
          }
        ).picture;
        expect(uploaded.body).toMatchObject({ slot: 'logo', picture: { width: 256, height: 128 } });
        expect(picture.sizes['l128']).toEqual({
          png: `/catalog/brand-images/${code}/${picture.imageId}/l128`,
          webp: `/catalog/brand-images/${code}/${picture.imageId}/l128.webp`,
          avif: `/catalog/brand-images/${code}/${picture.imageId}/l128.avif`,
        });

        const saved = await http()
          .put(`${ADMIN}/${BRAND_A}`)
          .set(editor)
          .send({
            version: 1,
            name: 'Acme Foods',
            logoImageId: picture.imageId,
            logoAlt: 'Acme Foods logo',
          })
          .expect(200);
        expect(saved.body).toMatchObject({ brand: { logoImageId: picture.imageId } });
        // A logo saved as the header is refused.
        const wrongSlot = await http()
          .put(`${ADMIN}/${BRAND_A}`)
          .set(editor)
          .send({
            version: 2,
            name: 'Acme Foods',
            logoImageId: picture.imageId,
            logoAlt: 'Acme Foods logo',
            headerImageId: picture.imageId,
          })
          .expect(400);
        expect(wrongSlot.body).toMatchObject({
          code: 'validation.failed',
          details: { fields: [{ path: 'headerImageId', code: 'not-found' }] },
        });

        const page = await http().get(`${ADMIN}/${BRAND_A}`).set(editor).expect(200);
        expect(page.body).toMatchObject({
          logo: { imageId: picture.imageId },
          header: null,
          publishedProductCount: expect.any(Number) as unknown,
          sellerCount: expect.any(Number) as unknown,
          mergedIntoName: null,
        });

        // The picture needs no session; the Market is in the path.
        const file = await http()
          .get(`/catalog/brand-images/${code}/${picture.imageId}/l128.webp`)
          .expect(200);
        expect(file.headers['content-type']).toBe('image/webp');
        expect(file.headers['cache-control']).toBe('public, max-age=31536000, immutable');
        expect(file.headers['x-content-type-options']).toBe('nosniff');
        await http().get(`/catalog/brand-images/${code}/${picture.imageId}/h800`).expect(404);
        await http().get(`/catalog/brand-images/${code}/${BRAND_B}/l128`).expect(404);

        // The admin page previews through its relay, under the admin session.
        const preview = await http()
          .get(`${ADMIN}/images/${picture.imageId}/l256`)
          .set(editor)
          .expect(200);
        expect(preview.headers['content-type']).toBe('image/png');
        expect(preview.headers['cache-control']).toBe('private, no-store');
        await http().get(`${ADMIN}/images/${picture.imageId}/h1600`).set(editor).expect(404);
      });

      it('refuses an upload that is not a picture, too small, or without the edit key', async () => {
        await boot();
        await seeded(code);
        const editor = adminSession(code, EDITOR, 22);
        const text = await http()
          .post(`${ADMIN}/images`)
          .set(editor)
          .send({ slot: 'logo', image: Buffer.from('<svg></svg>').toString('base64') })
          .expect(415);
        expect(text.body).toMatchObject({ code: 'file.unsupported-type' });
        const small = await http()
          .post(`${ADMIN}/images`)
          .set(editor)
          .send({ slot: 'header', image: (await png(400, 100)).toString('base64') })
          .expect(422);
        expect(small.body).toMatchObject({ code: 'file.too-small' });
        const wide = await http()
          .post(`${ADMIN}/images`)
          .set(editor)
          .send({ slot: 'logo', image: (await png(500, 100)).toString('base64') })
          .expect(422);
        expect(wide.body).toMatchObject({ code: 'file.bad-shape' });
        const reader = adminSession(code, MODERATOR, 23);
        await http()
          .post(`${ADMIN}/images`)
          .set(reader)
          .send({ slot: 'logo', image: (await png(100, 100)).toString('base64') })
          .expect(403);
      });

      it('lists the languages and saves the whole page in one version', async () => {
        await boot();
        await seeded(code);
        const editor = adminSession(code, EDITOR, 25);
        const viewer = adminSession(code, VIEWER, 26);
        const languages = await http().get(`${ADMIN}/languages`).set(viewer).expect(200);
        expect(languages.body).toEqual({ languages: LANGUAGES });
        const url = `${ADMIN}/${BRAND_A}/page`;
        const body = {
          version: 1,
          content: { name: 'Acme Tea', summary: 'Fine tea.' },
          texts: [{ locale: 'fa', summary: 'چای خوب' }],
          seo: { title: 'Acme', description: null, noindex: false },
          headerFocus: { x: 10, y: 90 },
          aliases: ['Acme Co'],
        };
        await http().put(url).set(viewer).send(body).expect(403);
        const noToken = Object.fromEntries(
          Object.entries(editor).filter(([name]) => name !== 'x-csrf-token'),
        );
        await http().put(url).set(noToken).send(body).expect(403);
        const saved = await http().put(url).set(editor).send(body).expect(200);
        expect(saved.body).toMatchObject({
          brand: { version: 2, summary: 'Fine tea.', headerFocus: { x: 10, y: 90 } },
          texts: [{ locale: 'fa', summary: 'چای خوب', status: 'translated' }],
          translations: { done: 1, total: 2 },
          aliases: ['Acme Co'],
        });
        const { texts } = saved.body as { texts: readonly object[] };
        expect(texts[0]).not.toHaveProperty('updatedBy');
        const page = await http().get(`${ADMIN}/${BRAND_A}`).set(viewer).expect(200);
        expect(page.body).toMatchObject({
          summaryLocale: 'en',
          seo: { title: 'Acme' },
          texts,
          translations: { done: 1, total: 2 },
        });
        const missing = await http().get(`${ADMIN}?missingLocale=fa`).set(viewer).expect(200);
        const list = missing.body as { items: readonly { id: string }[]; total: number };
        expect(list.items.map((item) => item.id)).not.toContain(BRAND_A);
        expect(list.total).toBeGreaterThan(0);
        await http().put(url).set(editor).send(body).expect(409);
        const refused = await http()
          .put(url)
          .set(editor)
          .send({ version: 2, texts: [{ locale: 'tr', summary: 'x' }] })
          .expect(400);
        expect(refused.body).toMatchObject({
          code: 'validation.failed',
          details: { fields: [{ path: 'texts.0.locale', code: 'not-writable' }] },
        });
        await http().put(url).set(editor).send({ version: 2, extra: 1 }).expect(400);
      });

      it('says when the languages cannot be read', async () => {
        await boot();
        await seeded(code);
        languagesReadable = false;
        const answer = await http()
          .get(`${ADMIN}/languages`)
          .set(adminSession(code, VIEWER, 27))
          .expect(503);
        expect(answer.body).toMatchObject({ code: 'brand.languages-unavailable' });
      });

      it('replaces the other spellings and names the brand holding a taken one', async () => {
        await boot();
        await seeded(code);
        const editor = adminSession(code, EDITOR, 24);
        const set = await http()
          .put(`${ADMIN}/${BRAND_A}/aliases`)
          .set(editor)
          .send({ version: 1, aliases: ['Acme Co', 'ACME AUSTRALIA'] })
          .expect(200);
        expect(set.body).toMatchObject({
          aliases: ['ACME AUSTRALIA', 'Acme Co'],
          added: 2,
          removed: 0,
          brand: { version: 2 },
        });
        const taken = await http()
          .put(`${ADMIN}/${BRAND_B}/aliases`)
          .set(editor)
          .send({ version: 1, aliases: ['acme co'] })
          .expect(409);
        expect(taken.body).toMatchObject({
          code: 'brand.alias-taken',
          details: { alias: 'acme co', brands: [{ id: BRAND_A }] },
        });
        await http()
          .put(`${ADMIN}/${BRAND_A}/aliases`)
          .set(editor)
          .send({ version: 1, aliases: [] })
          .expect(409);
        await http()
          .put(`${ADMIN}/${BRAND_A}/aliases`)
          .set(editor)
          .send({ version: 2, aliases: [], extra: true })
          .expect(400);
      });
    });

    describe('admin routes: the Unlinked names page', () => {
      const UNLINKED = '/catalog/admin/unlinked-brand-names';
      const seedTexts = () => {
        unlinked.products = [
          { text: 'Acme Tea Co', seller: 's1', brandId: null },
          { text: 'ACME TEA CO.', seller: 's2', brandId: null },
          { text: 'Generic', seller: null, brandId: null },
        ];
      };

      it('lets the Viewer list and export, and refuses its writes', async () => {
        await boot();
        await seeded(code);
        seedTexts();
        const viewer = adminSession(code, VIEWER, 30);
        const list = await http().get(UNLINKED).set(viewer).expect(200);
        expect(list.headers['cache-control']).toContain('no-store');
        expect(list.body).toMatchObject({
          total: 2,
          openCount: 2,
          items: [
            { nameKey: 'acmeteaco', productCount: 2, sellerCount: 2, actions: [] },
            { nameKey: 'generic', productCount: 1, sellerCount: 0, actions: [] },
          ],
        });
        const file = await http().get(`${UNLINKED}/export`).set(viewer).expect(200);
        expect(file.headers['content-disposition']).toContain('unlinked-brand-names-');
        expect(file.text.split('\r\n')[0]).toContain('Name as typed');
        await http().get(UNLINKED).query({ view: 'archived' }).set(viewer).expect(400);
        for (const [path, body] of [
          [`${UNLINKED}/link`, { nameKey: 'acmeteaco', brandId: BRAND_A }],
          [`${UNLINKED}/ignore`, { ignored: true, nameKeys: ['generic'] }],
        ] as const) {
          const refused = await http().post(path).set(viewer).send(body).expect(403);
          expect(refused.body).toMatchObject({ code: 'access.denied' });
        }
        await http()
          .get(UNLINKED)
          .set(adminSession(code, MODERATOR, 31))
          .expect(403);
      });

      it('links a name to a brand and sets one aside, with the CSRF token', async () => {
        await boot();
        await seeded(code);
        seedTexts();
        const editor = adminSession(code, EDITOR, 32);
        const withoutCsrf: Record<string, string> = { ...editor };
        delete withoutCsrf['x-csrf-token'];
        await http()
          .post(`${UNLINKED}/link`)
          .set(withoutCsrf)
          .send({ nameKey: 'acmeteaco', brandId: BRAND_A })
          .expect(403);
        const linked = await http()
          .post(`${UNLINKED}/link`)
          .set(editor)
          .send({ nameKey: 'acmeteaco', brandId: BRAND_A })
          .expect(200);
        expect(linked.body).toMatchObject({
          aliasesAdded: ['ACME TEA CO.', 'Acme Tea Co'],
          productsLinked: 2,
          brand: { id: BRAND_A, version: 2 },
        });
        const gone = await http()
          .post(`${UNLINKED}/link`)
          .set(editor)
          .send({ nameKey: 'acmeteaco', brandId: BRAND_A })
          .expect(404);
        expect(gone.body).toMatchObject({ code: 'brand-name.not-found' });
        const draft = await http()
          .post(`${UNLINKED}/link`)
          .set(editor)
          .send({ nameKey: 'generic', brandId: DRAFT })
          .expect(409);
        expect(draft.body).toMatchObject({ code: 'brand.not-active' });
        await http()
          .post(`${UNLINKED}/ignore`)
          .set(editor)
          .send({ ignored: true, nameKeys: ['generic'], extra: 1 })
          .expect(400);
        const ignored = await http()
          .post(`${UNLINKED}/ignore`)
          .set(editor)
          .send({ ignored: true, nameKeys: ['generic'] })
          .expect(200);
        expect(ignored.body).toEqual({ changed: 1, skipped: 0 });
        const open = await http().get(UNLINKED).set(editor).expect(200);
        expect(open.body).toMatchObject({ total: 0, openCount: 0 });
        const set = await http().get(UNLINKED).query({ view: 'ignored' }).set(editor).expect(200);
        expect(set.body).toMatchObject({
          items: [{ nameKey: 'generic', actions: ['link', 'unignore'] }],
        });
      });
    });

    describe('brand pickers of the product form', () => {
      const SELLER_PICKER = '/catalog/seller/brand-picker';
      const ADMIN_PICKER = '/catalog/admin/brand-picker';

      it('offers active brands only, best match first, with the alias that matched', async () => {
        await boot();
        await seeded(code);
        brands.seed(brandState(id<'Brand'>(0xc811), 'Golden Acme'));
        brands.seed(brandState(id<'Brand'>(0xc812), 'Acme'));
        brands.seedAlias(BRAND_B, 'Acmeo Fuji');
        const answer = await http()
          .get(SELLER_PICKER)
          .query({ search: 'acme' })
          .set(sellerSession(code))
          .expect(200);
        expect(answer.headers['cache-control']).toBe('no-store');
        expect(answer.body).toEqual({
          items: [
            { id: id<'Brand'>(0xc812), slug: 'acme', name: 'Acme', matchedAlias: null },
            { id: BRAND_A, slug: 'acme-tea', name: 'Acme Tea', matchedAlias: null },
            {
              id: id<'Brand'>(0xc811),
              slug: 'golden-acme',
              name: 'Golden Acme',
              matchedAlias: null,
            },
            { id: BRAND_B, slug: 'fuji-foods', name: 'Fuji Foods', matchedAlias: 'Acmeo Fuji' },
          ],
          match: { id: id<'Brand'>(0xc812), name: 'Acme' },
        });
        // The draft and the archived brand are offered to nobody.
        const draft = await http()
          .get(SELLER_PICKER)
          .query({ search: 'brand' })
          .set(sellerSession(code))
          .expect(200);
        expect(draft.body).toEqual({ items: [], match: null });
      });

      it('names the brand an alias links to, and none for an unknown text', async () => {
        await boot();
        await seeded(code);
        brands.seedAlias(BRAND_B, 'FujiCo');
        const alias = await http()
          .get(SELLER_PICKER)
          .query({ search: '  fujico ' })
          .set(sellerSession(code))
          .expect(200);
        expect(alias.body).toMatchObject({ match: { id: BRAND_B, name: 'Fuji Foods' } });
        const unknown = await http()
          .get(SELLER_PICKER)
          .query({ search: 'Nobody Makes This' })
          .set(sellerSession(code))
          .expect(200);
        expect(unknown.body).toEqual({ items: [], match: null });
      });

      it('lists by name without a text and keeps to the limit', async () => {
        await boot();
        await seeded(code);
        const answer = await http()
          .get(SELLER_PICKER)
          .query({ limit: '1' })
          .set(sellerSession(code))
          .expect(200);
        expect(answer.body).toEqual({
          items: [{ id: BRAND_A, slug: 'acme-tea', name: 'Acme Tea', matchedAlias: null }],
          match: null,
        });
      });

      it('refuses a bad query, an unknown key and a request without a session', async () => {
        await boot();
        await seeded(code);
        for (const query of [{ limit: '0' }, { limit: '51' }, { limit: 'x' }, { other: '1' }]) {
          const refused = await http()
            .get(SELLER_PICKER)
            .query(query)
            .set(sellerSession(code))
            .expect(400);
          expect(refused.body).toMatchObject({ code: 'validation.failed' });
        }
        await http()
          .get(SELLER_PICKER)
          .query({ search: 'x'.repeat(121) })
          .set(sellerSession(code))
          .expect(400);
        await http()
          .get(SELLER_PICKER)
          .set({ 'x-market-id': code, ...panelHeaders(code, 'seller') })
          .expect(401);
      });

      it('serves the admin form under catalog.platform-product.edit only', async () => {
        await boot();
        await seeded(code);
        const answer = await http()
          .get(ADMIN_PICKER)
          .query({ search: 'fuji' })
          .set(adminSession(code, MODERATOR, 1))
          .expect(200);
        expect(answer.body).toEqual({
          items: [{ id: BRAND_B, slug: 'fuji-foods', name: 'Fuji Foods', matchedAlias: null }],
          match: null,
        });
        // The brand editor role holds catalog.brand.read but not the product key.
        const refused = await http()
          .get(ADMIN_PICKER)
          .set(adminSession(code, EDITOR, 2))
          .expect(403);
        expect(refused.body).toMatchObject({ code: 'access.denied' });
        // A seller session is not an admin one.
        await http().get(ADMIN_PICKER).set(sellerSession(code)).expect(401);
      });
    });

    describe('seller proposal', () => {
      const SELLER_ROUTE = '/catalog/seller/brands';

      it('refuses a seller without an own-brand product, and creates nothing', async () => {
        await boot();
        await seeded(code);
        const refused = await http()
          .post(SELLER_ROUTE)
          .set(sellerSession(code))
          .send({ name: 'My Label' })
          .expect(403);
        expect(refused.body).toEqual({ statusCode: 403, code: 'brand.own-brand-required' });
        expect(brands.brands.size).toBe(4);
      });

      it('refuses a seller who may not sell, and a request without a session', async () => {
        await boot();
        await seeded(code);
        brands.ownBrandSellers.add(`${code}:${SELLER}`);
        eligible = false;
        const notEligible = await http()
          .post(SELLER_ROUTE)
          .set(sellerSession(code))
          .send({ name: 'My Label' })
          .expect(403);
        expect(notEligible.body).toMatchObject({ code: 'seller.not-eligible' });
        await http()
          .post(SELLER_ROUTE)
          .set({ 'x-market-id': code, ...panelHeaders(code, 'seller') })
          .send({ name: 'My Label' })
          .expect(401);
        expect(brands.brands.size).toBe(4);
      });

      it("lists the seller's own proposals with where each stands, never another seller's", async () => {
        await boot();
        await seeded(code);
        const at = (iso: string) => Temporal.Instant.from(iso);
        brands.seed(
          brandState(id<'Brand'>(0xc821), 'Waiting Label', {
            status: 'draft',
            proposedBySellerId: SELLER,
            createdAt: at('2026-12-01T00:00:00Z'),
          }),
        );
        brands.seed(
          brandState(id<'Brand'>(0xc822), 'Live Label', {
            status: 'active',
            proposedBySellerId: SELLER,
            approvedBy: EDITOR,
            createdAt: at('2026-11-01T00:00:00Z'),
          }),
        );
        brands.seed(
          brandState(id<'Brand'>(0xc823), 'Refused Label', {
            status: 'archived',
            proposedBySellerId: SELLER,
            archiveReason: 'Not a brand name',
            createdAt: at('2026-10-01T00:00:00Z'),
          }),
        );
        brands.ownBrandSellers.add(`${code}:${SELLER}`);
        const answer = await http().get(SELLER_ROUTE).set(sellerSession(code)).expect(200);
        expect(answer.headers['cache-control']).toBe('no-store');
        expect(answer.body).toMatchObject({
          openCount: 1,
          maxOpen: 5,
          hasOwnBrandProduct: true,
          items: [
            { name: 'Waiting Label', status: 'waiting', reason: null },
            { name: 'Live Label', status: 'approved', reason: null },
            { name: 'Refused Label', status: 'turned-down', reason: 'Not a brand name' },
          ],
        });
        // The seeded Draft Brand was proposed by another seller.
        expect(JSON.stringify(answer.body)).not.toContain('Draft Brand');
        await http().get(SELLER_ROUTE).query({ x: '1' }).set(sellerSession(code)).expect(400);
        await http()
          .get(SELLER_ROUTE)
          .set({ 'x-market-id': code, ...panelHeaders(code, 'seller') })
          .expect(401);
      });

      it('creates a draft proposal for a seller with an own-brand product; it is not public until approved', async () => {
        await boot();
        await seeded(code);
        brands.ownBrandSellers.add(`${code}:${SELLER}`);
        const created = await http()
          .post(SELLER_ROUTE)
          .set(sellerSession(code))
          .send({ name: 'My Label', originCountry: 'AU' })
          .expect(201);
        expect(created.body).toMatchObject({ slug: 'my-label', status: 'draft' });
        const brandId = (created.body as { brandId: string }).brandId;
        expect(brands.brands.get(brandId as Id<'Brand'>)).toMatchObject({
          status: 'draft',
          proposedBySellerId: SELLER,
          approvedBy: null,
        });
        await http().get('/catalog/brands/my-label').set({ 'x-market-id': code }).expect(404);

        const twin = await http()
          .post(SELLER_ROUTE)
          .set(sellerSession(code))
          .send({ name: 'Acme Tea' })
          .expect(409);
        expect(twin.body).toMatchObject({ code: 'brand.near-duplicate' });
        const body = twin.body as { details?: unknown };
        // The look-alike named is the live brand, never another seller's draft.
        expect(JSON.stringify(body)).not.toContain('Draft Brand');
        await http()
          .post(SELLER_ROUTE)
          .set(sellerSession(code))
          .send({ name: 'Other Label', status: 'active' })
          .expect(400);

        const editor = adminSession(code, EDITOR, 10);
        await http()
          .post(`${ADMIN}/${brandId}/approve`)
          .set(editor)
          .send({ version: 1 })
          .expect(200);
        await http().get('/catalog/brands/my-label').set({ 'x-market-id': code }).expect(200);
      });
    });

    describe('public reads', () => {
      const asVisitor = { 'x-market-id': code };

      it('reads an active brand by slug with the live product count, without a session', async () => {
        await boot();
        await seeded(code);
        brands.liveCounts.set(`${code}:${BRAND_A}`, 7);
        brands.seedText(BRAND_A, 'fa', 'چای خوب');
        brands.seedText(BRAND_A, 'ar', 'شاي');
        const response = await http().get('/catalog/brands/acme-tea').set(asVisitor).expect(200);
        expect(response.headers['cache-control']).toContain('no-store');
        expect(response.body).toEqual({
          slug: 'acme-tea',
          name: 'Acme Tea',
          summary: null,
          summaryLocale: 'en',
          // `ar` is a draft language here: its text is not public.
          texts: [{ locale: 'fa', summary: 'چای خوب' }],
          seo: { title: null, description: null, noindex: false },
          originCountry: null,
          logoImageId: null,
          logoAlt: null,
          headerImageId: null,
          headerFocus: { x: 50, y: 50 },
          productCount: 7,
        });
        // No private field leaks into the public answer.
        expect(Object.keys(response.body as object)).not.toEqual(
          expect.arrayContaining(['id', 'status', 'proposedBySellerId', 'approvedBy', 'version']),
        );
      });

      it('answers 404 for a draft, an archived and an unknown slug', async () => {
        await boot();
        await seeded(code);
        for (const slug of ['draft-brand', 'old-brand', 'no-such-brand']) {
          const response = await http().get(`/catalog/brands/${slug}`).set(asVisitor).expect(404);
          expect(response.body).toEqual({ statusCode: 404, code: 'brand.not-found' });
        }
        await http().get('/catalog/brands/Not_A_Slug').set(asVisitor).expect(404);
      });

      it('lists the active brands A to Z in sections', async () => {
        await boot();
        await seeded(code);
        brands.seed(brandState(id<'Brand'>(0xc810), 'Apple Orchard'));
        brands.seed(brandState(id<'Brand'>(0xc811), '7 Seas'));
        const response = await http().get('/catalog/brands').set(asVisitor).expect(200);
        expect(response.body).toEqual({
          sections: [
            {
              letter: 'A',
              brands: [
                expect.objectContaining({ slug: 'acme-tea', name: 'Acme Tea' }),
                expect.objectContaining({ slug: 'apple-orchard' }),
              ],
            },
            { letter: 'F', brands: [expect.objectContaining({ slug: 'fuji-foods' })] },
            { letter: '#', brands: [expect.objectContaining({ slug: '7-seas' })] },
          ],
          truncated: false,
        });
        await http().get('/catalog/brands?x=1').set(asVisitor).expect(400);
      });
    });
  });
});
