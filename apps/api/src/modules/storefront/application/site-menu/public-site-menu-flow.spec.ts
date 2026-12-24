import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { SiteCategory } from '../../domain/site-links';
import type { SiteMenu, SiteMenuDocument } from '../../domain/site-menu';
import type { PageRecord, PageRepository, VersionRecord } from '../ports/page.repository';
import type { PublicSiteMenuDependencies } from '../storefront-dependencies';
import { SyncStorefrontSiteMenuTexts } from '../use-cases/sync-site-menu-texts.use-case';
import { ViewPublicStorefrontSiteMenus } from '../use-cases/view-public-site-menus.use-case';
import { MemorySiteMenuStore } from './memory-site-menu-store';
import { SITE_MENU_MEMORY_MS, type PublicSiteMenus } from './public-site-menu-flow';
import { publishedSiteMenu } from './site-menu-flow';
import { fakePlanPages } from '../fake-plan-pages';

// The public read of the left menu and the Browse menu (PR 2.2) on both Market fixtures: the same
// answer from the older navigation page and from a stored version, liveness that follows its
// owners with no publish, what is remembered and for how long, the languages, and the translation
// of the labels. What a menu looks like is site-menu-public.spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-23T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const MEAT = id<'Category'>(0xc1);
const LAMB = id<'Category'>(0xc2);
const PAGE = id<'StorefrontPage'>(0xa1);

/** The older navigation page's lists, as its form saves them. */
let entryNumber = 0;
const navigation = (lists: { rail?: [string, string][]; categories?: [string, string?][] }) => {
  const entry = (module: string, config: unknown) => ({
    id: id((entryNumber += 1) + 0x1000),
    module,
    enabled: true,
    revision: 1,
    config,
  });
  return {
    rail: (lists.rail ?? []).map(([label, key]) =>
      entry('nav-link', { label, target: { kind: 'system-page', key } }),
    ),
    'drawer-categories': (lists.categories ?? []).map(([categoryId, label]) =>
      entry('nav-category', label === undefined ? { categoryId } : { categoryId, label }),
    ),
  };
};

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('public site menus in market %s (other market %s)', (code, otherCode) => {
  const market = testMarketContext(code, 'default');
  const buyer = testCallContext(market, 'anonymous', 'site-menu-buyer-0001');
  const system = testCallContext(market, 'system', 'site-menu-system-0001');
  const stranger = testCallContext(
    testMarketContext(otherCode, 'default'),
    'anonymous',
    'site-menu-other-0001',
  );
  const gate = createUseCaseGate(markets, null);

  let clock: FixedClock;
  let units: FakeUnitOfWork;
  let store: MemorySiteMenuStore;
  let older: unknown;
  let categories: SiteCategory[] | null;
  let languages: string[] | null;
  let translations: Record<string, string> | null;
  let failPages: boolean;
  let synced: { prefix: string; keys: string[] }[];
  let asked: string[];
  let deps: PublicSiteMenuDependencies;
  let view: ViewPublicStorefrontSiteMenus;
  let sync: SyncStorefrontSiteMenuTexts;

  const outside = <T>(name: string, answer: T) => {
    expect(units.open).toBe(0);
    asked.push(name);
    return Promise.resolve(answer);
  };
  const store_ = (menu: SiteMenu, kind: 'draft' | 'published', document: SiteMenuDocument) => {
    const version = store.rows(market, menu).length + 1;
    return store.append(market, menu, {
      version,
      kind,
      document,
      restoredFrom: null,
      changedAt: T0,
      changedBy: ADMIN,
    });
  };

  beforeEach(() => {
    clock = new FixedClock(T0);
    units = new FakeUnitOfWork();
    store = new MemorySiteMenuStore();
    older = null;
    const row = { imageUrl: null, inMenu: true, parentId: null };
    categories = [
      { ...row, id: MEAT, slug: 'meat', name: 'Meat' },
      { ...row, id: LAMB, slug: 'lamb', name: 'Lamb' },
    ];
    languages = ['en', 'fa'];
    translations = null;
    failPages = false;
    synced = [];
    asked = [];
    const here = (target: MarketContext) => target.marketId === market.marketId;
    deps = {
      unitOfWork: units,
      clock,
      siteMenus: store,
      pages: {
        findSystemPage: (target: MarketContext, key: string) => {
          if (failPages) return Promise.reject(new Error('database down'));
          return Promise.resolve(
            here(target) && key === 'navigation' && older !== null
              ? ({ id: PAGE, templateKey: 'system.navigation' } as PageRecord)
              : null,
          );
        },
        findPublished: () =>
          Promise.resolve({
            placements: older,
            updatedAt: T0,
            updatedBy: ADMIN,
            publishedAt: T0,
            publishedBy: ADMIN,
          } as unknown as VersionRecord),
        findDraft: () => Promise.resolve(null),
        publishedSystemKeys: () => Promise.resolve([]),
        pagesByIds: () => Promise.resolve([]),
        summaries: () => Promise.resolve([]),
      } as unknown as PageRepository,
      siteTargets: {
        languages: () => outside('languages', languages),
        categories: (_c, language) => outside(`categories ${language}`, categories),
        products: () => outside('products', new Map()),
        sellerOfSlug: () => Promise.resolve(null),
        brandOfSlug: () => Promise.resolve(null),
      },
      pageTranslations: {
        reviewedKeys: () => Promise.resolve(null),
        texts: () => Promise.resolve(null),
        textsOf: (_c, language, prefixes) =>
          outside(`texts ${language} ${prefixes.join(' ')}`, translations),
        sync: (_c, prefix, texts) => {
          synced.push({ prefix, keys: texts.map((text) => text.key.slice(prefix.length)) });
          return Promise.resolve({ ok: true });
        },
      },
    };
    view = new ViewPublicStorefrontSiteMenus(gate, deps);
    sync = new SyncStorefrontSiteMenuTexts(gate, deps);
  });

  const read = async (language?: string, context = buyer): Promise<PublicSiteMenus> => {
    const result = await view.execute(context, { language });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const hrefs = (answer: PublicSiteMenus) => answer.left.links.map((link) => link.href);
  const later = () => clock.advance(Temporal.Duration.from({ milliseconds: SITE_MENU_MEMORY_MS }));

  it('answers the default menus before anything is published', async () => {
    const answer = await read();
    expect(answer).toMatchObject({
      language: null,
      left: { version: 0, showMoreAfter: null },
      browse: {
        version: 0,
        shortcuts: [{ id: 'offers', label: 'Special prices', href: '/offers' }],
        categories: { automatic: true, items: [] },
      },
    });
    expect(hrefs(answer)).toEqual(['/', '/offers', '/sellers', '/sell']);
    expect(answer.left.links.every((link) => link.ownName)).toBe(true);
  });

  it('answers the approved navigation page the same way the stored version does', async () => {
    older = navigation({
      rail: [
        ['Sellers', 'sellers'],
        ['Fresh deals', 'offers'],
        ['Gift cards', 'gift-cards'],
      ],
      categories: [[LAMB, 'Lamb cuts'], [MEAT]],
    });
    const converted = await read();
    expect(converted.left).toMatchObject({
      version: 1,
      links: [
        { id: 'sellers', label: 'Sellers', ownName: true, href: '/sellers' },
        { id: 'offers', label: 'Fresh deals', ownName: false, href: '/offers' },
      ],
    });
    expect(converted.browse.categories).toMatchObject({
      automatic: false,
      items: [
        { categoryId: LAMB, label: 'Lamb cuts', href: '/c/lamb' },
        { categoryId: MEAT, label: null, href: '/c/meat' },
      ],
    });
    // An admin of the new editor stores exactly what was converted, then publishes it.
    for (const menu of ['left', 'browse'] as const) {
      const { document } = await publishedSiteMenu(deps, market, menu);
      await store_(menu, 'published', document);
    }
    older = null;
    later();
    const stored = await read();
    expect({ ...stored.left, version: 0 }).toEqual({ ...converted.left, version: 0 });
    expect(stored.browse.categories).toEqual(converted.browse.categories);
  });

  it('shows the newest published version, never a draft, and passes over a damaged one', async () => {
    await store_('left', 'published', { items: [], showMoreAfter: null });
    await store_('left', 'published', {
      items: [
        {
          id: 'sellers',
          label: null,
          icon: null,
          target: { kind: 'site-page', key: 'sellers' },
          shown: true,
        },
      ],
      showMoreAfter: null,
    });
    await store_('left', 'draft', {
      items: [
        {
          id: 'offers',
          label: null,
          icon: null,
          target: { kind: 'site-page', key: 'offers' },
          shown: true,
        },
      ],
      showMoreAfter: null,
    });
    expect(await read()).toMatchObject({ left: { version: 2, links: [{ href: '/sellers' }] } });
    await store.append(market, 'left', {
      version: 4,
      kind: 'published',
      document: null,
      restoredFrom: null,
      changedAt: T0,
      changedBy: ADMIN,
    });
    later();
    expect((await read()).left.version).toBe(2);
  });

  it('follows its owners with no publish, within the memory time, never keyed by version', async () => {
    older = navigation({ categories: [[LAMB], [MEAT]] });
    expect((await read()).browse.categories.items.map((item) => item.categoryId)).toEqual([
      LAMB,
      MEAT,
    ]);
    categories = categories!.map((row) => (row.id === LAMB ? { ...row, inMenu: false } : row));
    // Kept a moment: one read for many visitors.
    expect((await read()).browse.categories.items).toHaveLength(2);
    later();
    expect((await read()).browse.categories.items.map((item) => item.categoryId)).toEqual([MEAT]);
    // A change of the approved list shows after the same time, with the same version number.
    older = navigation({ categories: [[LAMB]] });
    later();
    expect((await read()).browse.categories).toEqual({ automatic: true, items: [] });
  });

  it('links to a plan page, named or typed, only while a program on it is live', async () => {
    const plan = fakePlanPages();
    plan.state.onAsk = () => expect(units.open).toBe(0);
    view = new ViewPublicStorefrontSiteMenus(gate, plan.into(deps));
    const { document } = await publishedSiteMenu(deps, market, 'left');
    const [first] = (document as { items: readonly object[] }).items;
    const entry = (key: string, target: object) => ({ ...first, id: key, label: 'Club', target });
    await store_('left', 'published', {
      ...document,
      items: [
        entry('offers', { kind: 'site-page', key: 'offers' }),
        entry('club', { kind: 'info-page', key: 'club' }),
        entry('typed', { kind: 'path', path: '/club' }),
      ],
    } as unknown as SiteMenuDocument);
    expect(hrefs(await read())).toEqual(['/offers']);
    plan.state.live = true;
    later();
    expect(hrefs(await read())).toEqual(['/offers', '/club', '/club']);
  });

  it('does not keep an answer catalog could not complete', async () => {
    older = navigation({ categories: [[MEAT]] });
    categories = null;
    expect((await read()).browse.categories).toEqual({ automatic: true, items: [] });
    categories = [
      { imageUrl: null, inMenu: true, parentId: null, id: MEAT, slug: 'meat', name: 'Meat' },
    ];
    expect((await read()).browse.categories.items).toHaveLength(1);
  });

  it('answers reviewed labels in a published language only, and asks no translation in English', async () => {
    older = navigation({ rail: [['Fresh deals', 'offers']], categories: [[LAMB, 'Lamb cuts']] });
    const lamb = (await read()).browse.categories.items[0]!.id;
    translations = {
      'page.sm-left.offers.label': 'پیشنهاد تازه',
      [`page.sm-browse.${lamb}.label`]: 'گوشت بره',
    };
    const fa = await read('fa');
    expect(fa.language).toBe('fa');
    expect(fa.left.links[0]).toMatchObject({ label: 'پیشنهاد تازه', ownName: false });
    expect(fa.browse.categories.items[0]).toMatchObject({ label: 'گوشت بره' });
    expect(asked).toContain('texts fa page.sm-left. page.sm-browse.');
    expect(asked).toContain('categories fa');
    // A language buyers cannot read, or a made-up code, is the default one.
    asked = [];
    for (const language of ['de', 'xx-YY', '../x']) {
      expect((await read(language)).language).toBeNull();
    }
    expect(asked.filter((name) => name.startsWith('texts'))).toEqual([]);
  });

  it('answers each Market its own menus', async () => {
    older = navigation({ rail: [['Sellers', 'sellers']] });
    expect(hrefs(await read())).toEqual(['/sellers']);
    expect(hrefs(await read(undefined, stranger))).toEqual(['/', '/offers', '/sellers', '/sell']);
  });

  it('answers unavailable when the menus cannot be read, and keeps nothing', async () => {
    failPages = true;
    const result = await view.execute(buyer, {});
    expect(result).toEqual({ ok: false, error: { code: 'access.unavailable' } });
    failPages = false;
    expect((await read()).left.version).toBe(0);
  });

  it('sends the labels admins wrote in what buyers see, both menus, as the system only', async () => {
    older = navigation({
      rail: [
        ['Fresh deals', 'offers'],
        ['Sellers', 'sellers'],
      ],
      categories: [[LAMB, 'Lamb cuts']],
    });
    expect(await sync.execute(system, undefined)).toEqual({
      ok: true,
      value: { code: 'storefront.site-menu-texts-synced', texts: 3 },
    });
    expect(synced).toEqual([
      { prefix: 'page.sm-left.', keys: ['offers.label'] },
      {
        prefix: 'page.sm-browse.',
        keys: ['offers.label', expect.stringMatching(/^category-.+\.label$/u)],
      },
    ]);
    expect((await sync.execute(buyer, undefined)).ok).toBe(false);
  });
});
