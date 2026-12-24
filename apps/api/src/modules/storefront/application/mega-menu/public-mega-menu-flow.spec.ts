import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { Problems } from '../../domain/fields';
import { parseMenu, type MenuDocument } from '../../domain/mega-menu';
import type { MenuPageAssignment } from '../../domain/mega-menu-pages';
import type { SiteCategory, SiteProduct } from '../../domain/site-links';
import type { PageRepository, VersionSummary } from '../ports/page.repository';
import type { PublicMegaMenuDependencies } from '../storefront-dependencies';
import { SyncStorefrontMegaMenuTexts } from '../use-cases/sync-mega-menu-texts.use-case';
import { ViewPublicStorefrontMegaMenu } from '../use-cases/view-public-mega-menu.use-case';
import { MemoryMegaMenuSettingsStore } from './memory-mega-menu-settings-store';
import { MemoryMegaMenuStore } from './memory-mega-menu-store';
import { MENU_MEMORY_MS } from './public-mega-menu-flow';
import { fakePlanPages } from '../fake-plan-pages';

// The public read of the mega menus (PR 1.3) on both Market fixtures: which menu a page shows,
// that liveness follows its owners with no publish, what is remembered and what is not, and the
// translation of a menu's texts. What a menu looks like is mega-menu-public.spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-23T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const MAIN = id<'StorefrontMegaMenu'>(0xe1);
const MEATS = id<'StorefrontMegaMenu'>(0xe2);
const MEAT = id<'Category'>(0xc1);
const LAMB = id<'Category'>(0xc2);
const SHANK = id<'Product'>(0x91);
const STORE = id<'Seller'>(0x51);
const BRAND = id<'Brand'>(0xb1);
const LIVE_PAGE = id<'StorefrontPage'>(0xa1);
const DRAFT_PAGE = id<'StorefrontPage'>(0xa2);

const parsed = (...items: unknown[]): MenuDocument => {
  const problems: Problems = [];
  const document = parseMenu(problems, 'document', { items });
  if (document === null) throw new Error(JSON.stringify(problems));
  return document;
};
const link = (key: string, target: object, label: string | null = null) => ({
  id: key,
  label,
  target,
  panel: null,
});
const MAIN_DOCUMENT = parsed(
  link('offers', { kind: 'site-page', key: 'offers' }),
  link('meat', { kind: 'category', id: MEAT }),
  link('shank', { kind: 'product', id: SHANK }),
  link('ramadan', { kind: 'landing-page', id: LIVE_PAGE }),
);

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('public mega menu in market %s (other market %s)', (code, otherCode) => {
  const market = testMarketContext(code, 'default');
  const buyer = testCallContext(market, 'anonymous', 'menu-buyer-0001');
  const system = testCallContext(market, 'system', 'menu-system-0001');
  const stranger = testCallContext(
    testMarketContext(otherCode, 'default'),
    'anonymous',
    'menu-other-0001',
  );
  const gate = createUseCaseGate(markets, null);

  let clock: FixedClock;
  let units: FakeUnitOfWork;
  let deps: PublicMegaMenuDependencies;
  let menus: MemoryMegaMenuStore;
  let settings: MemoryMegaMenuSettingsStore;
  let categories: SiteCategory[] | null;
  let products: Map<string, SiteProduct> | null;
  let sellers: Map<string, string> | null;
  let published: string[];
  let translations: Record<string, string> | null;
  let languages: string[] | null;
  let synced: { prefix: string; keys: string[] }[];
  let asked: string[];
  let view: ViewPublicStorefrontMegaMenu;
  let sync: SyncStorefrontMegaMenuTexts;

  const publish = (menuId: Id<'StorefrontMegaMenu'>, document: MenuDocument | null) => {
    const row = menus.rows.get(menuId);
    const version = (row?.versions.length ?? 0) + 1;
    const record = {
      version,
      kind: 'published' as const,
      document,
      restoredFrom: null,
      changedAt: T0,
      changedBy: ADMIN,
    };
    menus.rows.set(menuId, {
      market: code,
      archived: false,
      versions: [...(row?.versions ?? []), record],
      menu: {
        id: menuId,
        name: 'Secret name',
        version,
        publishedVersion: version,
        createdAt: T0,
        updatedAt: T0,
        updatedBy: ADMIN,
      },
    });
  };
  const switchTo = (enabled: boolean) =>
    settings.settings.set(code, {
      enabled,
      defaultMenuId: MAIN,
      version: 2,
      updatedAt: T0,
      updatedBy: ADMIN,
    });
  const give = (ref: string, menuId: string | null, more: Partial<MenuPageAssignment> = {}) => {
    const [kind, key] = ref.split(':') as [MenuPageAssignment['target']['kind'], string];
    const rows = settings.pages.get(code) ?? new Map<string, MenuPageAssignment>();
    settings.pages.set(code, rows);
    rows.set(ref, {
      target: { kind, key },
      menuId,
      includeSubcategories: false,
      includeProducts: false,
      ...more,
    });
  };
  const outside = <T>(name: string, answer: T) => {
    expect(units.open).toBe(0);
    asked.push(name);
    return Promise.resolve(answer);
  };

  beforeEach(() => {
    clock = new FixedClock(T0);
    units = new FakeUnitOfWork();
    menus = new MemoryMegaMenuStore();
    settings = new MemoryMegaMenuSettingsStore();
    const row = { imageUrl: null, inMenu: true };
    categories = [
      { ...row, id: MEAT, parentId: null, slug: 'meat', name: 'Meat' },
      { ...row, id: LAMB, parentId: MEAT, slug: 'lamb', name: 'Lamb' },
    ];
    products = new Map([[SHANK, { name: 'Lamb shank', categoryId: LAMB, imageId: null }]]);
    sellers = new Map([['al-noor', STORE]]);
    published = [LIVE_PAGE];
    translations = null;
    languages = ['en', 'fa'];
    synced = [];
    asked = [];
    publish(MAIN, MAIN_DOCUMENT);
    publish(MEATS, parsed(link('meats', { kind: 'category', id: MEAT }, 'Butcher')));
    switchTo(true);
    const pages = [
      { id: LIVE_PAGE, slug: 'ramadan-table', title: 'Ramadan table' },
      { id: DRAFT_PAGE, slug: 'eid-secret', title: 'Eid secret' },
    ].map((page) => ({ ...page, kind: 'dynamic', startsAt: null, endsAt: null, archivedAt: null }));
    deps = {
      unitOfWork: units,
      clock,
      menus,
      menuSettings: settings,
      pages: {
        publishedSystemKeys: () => Promise.resolve([]),
        findBySlug: (_m: MarketContext, slug: string) =>
          Promise.resolve(pages.find((page) => page.slug === slug) ?? null),
        pagesByIds: (_m: MarketContext, ids: readonly string[]) =>
          Promise.resolve(pages.filter((page) => ids.includes(page.id))),
        summaries: () =>
          Promise.resolve(
            published.map((pageId) => ({
              pageId,
              draftVersionNo: null,
              publishedVersionNo: 1,
              publishedAt: T0,
            })) as unknown as VersionSummary[],
          ),
      } as unknown as PageRepository,
      slideImages: { existing: () => Promise.resolve(new Map()) } as never,
      siteTargets: {
        languages: () => outside('languages', languages),
        categories: (_c, language) => outside(`categories ${language}`, categories),
        products: (_c, ids) =>
          outside(
            'products',
            products === null ? null : new Map([...products].filter(([key]) => ids.includes(key))),
          ),
        sellerOfSlug: (_c, slug) =>
          outside('seller', sellers === null ? null : { id: sellers.get(slug) ?? null }),
        brandOfSlug: (_c, slug) => outside('brand', { id: slug === 'zaytoun' ? BRAND : null }),
      },
      pageTranslations: {
        reviewedKeys: () => Promise.resolve(null),
        texts: (_c, language, prefix) => outside(`texts ${language} ${prefix}`, translations),
        textsOf: () => Promise.resolve(null),
        sync: (_c, prefix, texts) => {
          synced.push({ prefix, keys: texts.map((text) => text.key.slice(prefix.length)) });
          return Promise.resolve({ ok: true });
        },
      },
    };
    view = new ViewPublicStorefrontMegaMenu(gate, deps);
    sync = new SyncStorefrontMegaMenuTexts(gate, deps);
  });

  const read = async (path: string, language?: string, context: CallContext = buyer) => {
    const result = await view.execute(context, { path, language });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const idsAt = async (path: string) => (await read(path)).menu?.items.map((entry) => entry.id);
  const menuAt = async (path: string) => (await read(path)).menu?.id ?? null;
  const later = () => clock.advance(Temporal.Duration.from({ milliseconds: MENU_MEMORY_MS }));

  it('answers the default menu with final addresses, and never its admin name', async () => {
    const answer = await read('/');
    expect(answer).toMatchObject({
      variesByPage: false,
      menu: {
        id: MAIN,
        version: 1,
        language: null,
        items: [
          { label: 'Offers', link: { href: '/offers' } },
          { label: 'Meat', link: { href: '/c/meat' } },
          { label: 'Lamb shank', link: { href: `/p/lamb-shank-${SHANK}` } },
          { label: 'Ramadan table', link: { href: '/l/ramadan-table' } },
        ],
      },
    });
    expect(JSON.stringify(answer)).not.toMatch(/Secret name|updatedBy/u);
  });

  it('links to a plan page only while a program on it is live', async () => {
    const plan = fakePlanPages();
    plan.state.onAsk = () => expect(units.open).toBe(0);
    view = new ViewPublicStorefrontMegaMenu(gate, plan.into(deps));
    publish(
      MAIN,
      parsed(
        link('offers', { kind: 'site-page', key: 'offers' }),
        link('club', { kind: 'info-page', key: 'club' }),
      ),
    );
    expect(await idsAt('/')).toEqual(['offers']);
    plan.state.live = true;
    later();
    expect(await idsAt('/')).toEqual(['offers', 'club']);
  });

  it('answers no menu while switched off, on checkout, and in another Market', async () => {
    expect(await read('/checkout')).toEqual({ menu: null, variesByPage: true });
    expect(await read('/', undefined, stranger)).toEqual({ menu: null, variesByPage: false });
    switchTo(false);
    expect(await read('/')).toEqual({ menu: null, variesByPage: false });
    expect(asked).toEqual([]);
  });

  it('asks no owner about the page while no page has a choice of its own', async () => {
    products = null;
    await read(`/p/shank-${SHANK}`);
    await read('/s/al-noor');
    expect(asked).not.toContain('seller');
  });

  it('gives each kind of page its own choice', async () => {
    give('site-page:account', null);
    give(`landing-page:${LIVE_PAGE}`, MEATS);
    give(`seller:${STORE}`, MEATS);
    give(`brand:${BRAND}`, MEATS);
    give(`category:${MEAT}`, MEATS, { includeSubcategories: true, includeProducts: true });
    const shown: Record<string, string | null> = {};
    for (const path of [
      '/',
      '/account/orders',
      '/account/lists',
      '/l/ramadan-table',
      '/s/al-noor',
      '/s/unknown',
      '/brands/zaytoun',
      '/c/meat',
      '/c/lamb',
      '/c/unknown',
      `/p/shank-${SHANK}`,
      `/p/${id(0xff)}`,
      '/nowhere',
    ]) {
      const answer = await read(path);
      expect(answer.variesByPage).toBe(true);
      shown[path] = answer.menu?.id ?? null;
    }
    expect(shown).toEqual({
      '/': MAIN,
      '/account/orders': null,
      '/account/lists': null,
      '/l/ramadan-table': MEATS,
      '/s/al-noor': MEATS,
      '/s/unknown': MAIN,
      '/brands/zaytoun': MEATS,
      '/c/meat': MEATS,
      '/c/lamb': MEATS,
      '/c/unknown': MAIN,
      [`/p/shank-${SHANK}`]: MEATS,
      [`/p/${id(0xff)}`]: MAIN,
      '/nowhere': MAIN,
    });
  });

  it('answers a landing page that is not open like one that does not exist', async () => {
    give(`landing-page:${DRAFT_PAGE}`, MEATS);
    give('group:all-landing-pages', null);
    expect(await read('/l/eid-secret')).toEqual(await read('/l/no-such-page'));
    published = [LIVE_PAGE, DRAFT_PAGE];
    expect(await menuAt('/l/eid-secret')).toBe(MEATS);
  });

  it('refuses rather than guesses when the owner of the page cannot answer', async () => {
    give('group:all-sellers', null);
    sellers = null;
    expect(await view.execute(buyer, { path: '/s/al-noor' })).toEqual({
      ok: false,
      error: { code: 'access.unavailable' },
    });
    categories = null;
    expect((await view.execute(buyer, { path: '/c/meat' })).ok).toBe(false);
    expect((await view.execute(buyer, { path: 'c/meat' })).ok).toBe(false);
  });

  it('drops an entry that goes away with no publish, within the memory time', async () => {
    expect(await idsAt('/')).toEqual(['offers', 'meat', 'shank', 'ramadan']);
    categories = [];
    products = new Map();
    published = [];
    expect(await idsAt('/')).toHaveLength(4);
    later();
    expect(await idsAt('/')).toEqual(['offers']);
  });

  it('acts on a publish, the switch and a choice at once', async () => {
    await read('/');
    publish(MAIN, parsed(link('new', { kind: 'site-page', key: 'brands' })));
    expect(await idsAt('/')).toEqual(['new']);
    give('site-page:home', MEATS);
    expect(await menuAt('/')).toBe(MEATS);
  });

  it('hides what catalog could not answer and asks again on the next request', async () => {
    const kept = categories;
    categories = null;
    expect(await idsAt('/')).toEqual(['offers', 'shank', 'ramadan']);
    categories = kept;
    expect(await idsAt('/')).toHaveLength(4);
    asked = [];
    await read('/');
    expect(asked).toEqual([]);
  });

  it('answers the newest version that can be read, and no bar when nothing is left', async () => {
    publish(MAIN, null);
    expect((await read('/')).menu).toMatchObject({ version: 1 });
    publish(MAIN, parsed(link('gone', { kind: 'product', id: id(0xff) })));
    expect((await read('/')).menu).toBeNull();
  });

  it('uses reviewed translations, and asks nothing for a language that is not a code', async () => {
    translations = { [`page.m-${MAIN}.offers.label`]: 'پیشنهادها' };
    expect((await read('/', 'fa')).menu).toMatchObject({
      language: 'fa',
      items: [{ label: 'پیشنهادها' }, { label: 'Meat' }, {}, {}],
    });
    expect(asked).toContain('categories fa');
    const plain = (await read('/')).menu;
    expect([plain?.language, plain?.items[0]?.label]).toEqual([null, 'Offers']);
    asked = [];
    await read('/', '../fa');
    expect(asked).toEqual([]);
  });

  it('answers the default language for a code buyers cannot read, with no other read', async () => {
    await read('/');
    asked = [];
    for (const code of ['xx', 'zz', 'qqq']) {
      expect((await read('/', code)).menu).toMatchObject({ language: null });
    }
    expect(asked).toEqual(['languages']);
    // A fault is the default language too, and is asked again.
    later();
    languages = null;
    translations = { [`page.m-${MAIN}.offers.label`]: 'پیشنهادها' };
    expect((await read('/', 'fa')).menu).toMatchObject({ language: null });
    languages = ['fa'];
    expect((await read('/', 'fa')).menu).toMatchObject({ language: 'fa' });
  });

  it('hands the published texts to translation, and none once archived', async () => {
    const run = (menuId: unknown) => sync.execute(system, { menuId });
    expect(await run(MAIN)).toMatchObject({ value: { texts: 1 } });
    menus.rows.get(MAIN)!.archived = true;
    await run(MAIN);
    expect(synced).toEqual([
      { prefix: `page.m-${MAIN}.`, keys: ['offers.label'] },
      { prefix: `page.m-${MAIN}.`, keys: [] },
    ]);
    // A damaged version or an id that is none leaves the texts as they are.
    publish(MEATS, null);
    for (const menuId of [MEATS, 'x']) {
      expect(await run(menuId)).toEqual({
        ok: true,
        value: { code: 'storefront.mega-menu-texts-skipped' },
      });
    }
    expect((await sync.execute(buyer, { menuId: MAIN })).ok).toBe(false);
    expect(synced).toHaveLength(2);
  });
});
