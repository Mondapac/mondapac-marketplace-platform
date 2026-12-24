import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AccessDeclaration } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import {
  STOREFRONT_MEGA_MENU_PUBLISH,
  STOREFRONT_MEGA_MENU_READ,
} from '../../contracts/permissions';
import type { MenuCategory } from '../../domain/link-targets';
import { EMPTY_MENU } from '../../domain/mega-menu';
import { MENU_PAGE_LIMITS } from '../../domain/mega-menu-pages';
import type { MenuBrand, MenuSeller } from '../ports/menu-targets';
import type { PageRepository, VersionSummary } from '../ports/page.repository';
import type { MegaMenuDependencies } from '../storefront-dependencies';
import { ArchiveStorefrontMegaMenu } from '../use-cases/archive-mega-menu.use-case';
import { ListStorefrontMegaMenuPages } from '../use-cases/list-mega-menu-pages.use-case';
import { ListStorefrontMegaMenus } from '../use-cases/list-mega-menus.use-case';
import { SaveStorefrontMegaMenuPages } from '../use-cases/save-mega-menu-pages.use-case';
import { SaveStorefrontMegaMenuSettings } from '../use-cases/save-mega-menu-settings.use-case';
import { ViewStorefrontMegaMenuSettings } from '../use-cases/view-mega-menu-settings.use-case';
import { MemoryMegaMenuSettingsStore } from './memory-mega-menu-settings-store';
import { MemoryMegaMenuStore } from './memory-mega-menu-store';
import type { MegaMenuListView } from './mega-menu-flow';
import type { MegaMenuSettingsView, MenuPagesView } from './mega-menu-settings-flow';
import { fakePlanPages } from '../fake-plan-pages';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-23T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const READER = id<'Account'>(0x0e);
const ADMIN = id<'Account'>(0xad);
const MAIN = id<'StorefrontMegaMenu'>(0xe1);
const MEATS = id<'StorefrontMegaMenu'>(0xe2);
const DRAFT = id<'StorefrontMegaMenu'>(0xe3);
const MEAT = id<'Category'>(0xc1);
const STORE = id<'Seller'>(0x51);
const PAUSED = id<'Seller'>(0x52);
const BRAND = id<'Brand'>(0xb1);
const LIVE_PAGE = id<'StorefrontPage'>(0xa1);
const DRAFT_PAGE = id<'StorefrontPage'>(0xa2);
const ARCHIVED_PAGE = id<'StorefrontPage'>(0xa3);
const GONE = id(0xff);

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('mega menu settings in market %s (other market %s)', (code, otherCode) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(otherCode, 'default');
  const gate = createUseCaseGate(markets, {
    check: (context: CallContext, { rule }: AccessDeclaration) => {
      const actor = context.actor;
      const held =
        actor.kind === 'authenticated' && actor.accountId === ADMIN
          ? [STOREFRONT_MEGA_MENU_READ.key, STOREFRONT_MEGA_MENU_PUBLISH.key]
          : [STOREFRONT_MEGA_MENU_READ.key];
      const allowed =
        rule.kind === 'permissions' && rule.allOf.every((key) => held.includes(key as never));
      return Promise.resolve(
        allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      );
    },
  });
  const actorIn = (target: MarketContext, accountId: Id<'Account'>) =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population: 'admin',
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      `menu-settings-${accountId.slice(-4)}`,
    );
  const reader = actorIn(market, READER);
  const admin = actorIn(market, ADMIN);
  const stranger = actorIn(other, ADMIN);

  let menus: MemoryMegaMenuStore;
  let settings: MemoryMegaMenuSettingsStore;
  let audit: AuditEntry[];
  let events: { readonly aggregateId: string; readonly aggregateVersion: number }[];
  let units: FakeUnitOfWork;
  let categories: MenuCategory[] | null;
  let deps: MegaMenuDependencies;

  const addMenu = (menuId: Id<'StorefrontMegaMenu'>, name: string, published: boolean) => {
    const version = {
      version: 1,
      kind: published ? ('published' as const) : ('draft' as const),
      document: EMPTY_MENU,
      restoredFrom: null,
      changedAt: T0,
      changedBy: ADMIN,
    };
    menus.rows.set(menuId, {
      market: code,
      archived: false,
      versions: [version],
      menu: {
        id: menuId,
        name,
        version: 1,
        publishedVersion: published ? 1 : null,
        createdAt: T0,
        updatedAt: T0,
        updatedBy: ADMIN,
      },
    });
  };
  const outside = <T>(answer: T) => {
    expect(units.open).toBe(0);
    return Promise.resolve(answer);
  };

  beforeEach(() => {
    menus = new MemoryMegaMenuStore();
    settings = new MemoryMegaMenuSettingsStore();
    audit = [];
    events = [];
    units = new FakeUnitOfWork();
    categories = [{ id: MEAT, parentId: null, slug: 'meat', name: 'Meat', inMenu: false }];
    addMenu(MAIN, 'Main menu', true);
    addMenu(MEATS, 'Meat specialists', true);
    addMenu(DRAFT, 'Ramadan', false);
    const pages = [
      { id: LIVE_PAGE, slug: 'bbq', title: 'Weekend barbecue', archivedAt: null },
      { id: DRAFT_PAGE, slug: 'eid', title: 'Eid secret', archivedAt: null },
      { id: ARCHIVED_PAGE, slug: 'old', title: 'Old sale', archivedAt: T0 },
    ].map((page) => ({
      ...page,
      kind: 'dynamic',
      systemKey: null,
      templateKey: 'landing',
      seo: {},
      linked: null,
      startsAt: null,
      endsAt: null,
      archivedRedirect: null,
      createdAt: T0,
      updatedAt: T0,
    }));
    deps = {
      unitOfWork: units,
      menus,
      menuSettings: settings,
      menuTargets: {
        categories: () => outside(categories),
        publishedProducts: () => outside(new Set<string>()),
        sellers: (_c, ids) =>
          outside(
            new Map<string, MenuSeller>(
              (
                [
                  [STORE, { name: 'Al Noor', slug: 'al-noor' }],
                  [PAUSED, { name: 'Paused store', slug: null }],
                ] as const
              ).filter(([key]) => ids.includes(key)),
            ),
          ),
        brands: (_c, ids) =>
          outside(
            new Map<string, MenuBrand>(
              ids.includes(BRAND) ? [[BRAND, { name: 'Zaytoun', slug: 'zaytoun' }]] : [],
            ),
          ),
      },
      pages: {
        publishedSystemKeys: (_m: MarketContext, keys: readonly string[]) =>
          Promise.resolve(keys.filter((key) => key === 'help')),
        pagesByIds: (_m: MarketContext, ids: readonly string[]) =>
          Promise.resolve(pages.filter((page) => ids.includes(page.id))),
        summaries: () =>
          Promise.resolve([
            { pageId: LIVE_PAGE, draftVersionNo: null, publishedVersionNo: 1, publishedAt: T0 },
          ] as unknown as VersionSummary[]),
      } as unknown as PageRepository,
      slideImages: {} as never,
      blockedWords: { termsFor: () => [] },
      actors: {
        labelsOf: (_context, ids) =>
          Promise.resolve(
            new Map(ids.map((entry) => [entry, { kind: 'member' as const, displayName: 'Sara' }])),
          ),
      },
      audit: {
        record: (_c: CallContext, entry: AuditEntry) => {
          audit.push(entry);
          return Promise.resolve();
        },
      },
      ids: { next: () => id(0x99) },
      clock: new FixedClock(T0),
      outbox: {
        append: (_c, records) => {
          expect(units.open).toBe(1);
          events.push(...records);
          return Promise.resolve();
        },
      },
    };
  });

  type Answer = { ok: true; value: unknown } | { ok: false; error: { code: string } };
  type Runnable = new (
    g: typeof gate,
    d: MegaMenuDependencies,
  ) => { execute(c: CallContext, i: never): Promise<unknown> };
  const run = (type: Runnable, context: CallContext, input?: unknown) =>
    new type(gate, deps).execute(context, input as never) as Promise<Answer>;
  const value = async <T>(promise: Promise<Answer>): Promise<T> => {
    const result = await promise;
    if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
    return result.value as T;
  };
  const refusal = async (promise: Promise<Answer>) => {
    const result = await promise;
    if (result.ok) throw new Error('expected a refusal');
    return result.error as { code: string; fields?: unknown };
  };
  const view = (context = reader) =>
    value<MegaMenuSettingsView>(run(ViewStorefrontMegaMenuSettings, context));
  const save = (
    expectedVersion: number,
    enabled: unknown,
    defaultMenuId: unknown,
    context = admin,
  ) => run(SaveStorefrontMegaMenuSettings, context, { expectedVersion, enabled, defaultMenuId });
  const give = (expectedVersion: number, changes: Record<string, unknown>, context = admin) =>
    run(SaveStorefrontMegaMenuPages, context, {
      expectedVersion,
      changes: Object.entries(changes).map(([target, choice]) => ({
        target,
        choice: typeof choice === 'string' ? { menuId: choice } : choice,
      })),
    });
  const pagesOf = (input: unknown, context = reader) =>
    run(ListStorefrontMegaMenuPages, context, input);
  const archive = (menuId: string, body: Record<string, unknown> = {}) =>
    run(ArchiveStorefrontMegaMenu, admin, { id: menuId, body: { expectedVersion: 1, ...body } });

  it('starts switched off, with the published menus to choose from', async () => {
    expect(await view()).toMatchObject({
      enabled: false,
      defaultMenu: null,
      version: 1,
      updatedAt: null,
      updatedBy: null,
      menus: [
        { id: MAIN, name: 'Main menu', pageCount: 0 },
        { id: MEATS, name: 'Meat specialists', pageCount: 0 },
      ],
      noMenuPageCount: 0,
    });
  });

  it('switches on with a published default menu, and off without losing anything', async () => {
    const on = await value<MegaMenuSettingsView>(save(1, true, MAIN));
    expect(on).toMatchObject({
      enabled: true,
      defaultMenu: { id: MAIN, name: 'Main menu' },
      version: 2,
      updatedBy: { displayName: 'Sara' },
    });
    await value(give(2, { 'site-page:cart': MEATS }));
    const off = await value<MegaMenuSettingsView>(save(3, false, MAIN));
    expect(off).toMatchObject({ enabled: false, defaultMenu: { id: MAIN }, version: 4 });
    expect((await value<MenuPagesView>(pagesOf({ menuId: MEATS }))).items).toHaveLength(1);
    expect(audit.map((entry) => [entry.action, entry.after])).toMatchObject([
      ['storefront.mega-menu-settings.changed', { enabled: true, defaultMenuId: MAIN }],
      ['storefront.mega-menu-settings.page-changed', { shows: 'menu', pageKey: 'cart' }],
      ['storefront.mega-menu-settings.changed', { enabled: false, defaultMenuId: MAIN }],
    ]);
    expect(JSON.stringify(off)).not.toContain(ADMIN);
  });

  it('refuses to switch on without a published menu', async () => {
    for (const [menuId, problem] of [
      [null, 'required'],
      [undefined, 'required'],
      ['x', 'format'],
      [GONE, 'not-found'],
      [DRAFT, 'not-published'],
    ]) {
      expect(await refusal(save(1, true, menuId))).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'defaultMenuId', code: problem }],
      });
    }
    expect((await refusal(save(1, 'yes', MAIN))).fields).toEqual([
      { path: 'enabled', code: 'type' },
    ]);
    expect((await view()).version).toBe(1);
    expect(audit).toEqual([]);
  });

  it('refuses a stale version, and the same values change nothing', async () => {
    await value(save(1, true, MAIN));
    expect((await refusal(save(1, false, MAIN))).code).toBe('storefront.conflict');
    expect((await refusal(give(1, { 'site-page:cart': MEATS }))).code).toBe('storefront.conflict');
    audit.length = 0;
    expect((await value<MegaMenuSettingsView>(save(2, true, MAIN))).version).toBe(2);
    await value(give(2, { 'site-page:cart': null }));
    expect((await view()).version).toBe(2);
    expect(audit).toEqual([]);
  });

  it('gives pages a menu, moves one to another menu and gives the default back', async () => {
    const first = await value<MenuPagesView>(
      give(1, {
        [`category:${MEAT}`]: { menuId: MEATS, includeSubcategories: true, includeProducts: true },
        [`landing-page:${LIVE_PAGE}`]: MEATS,
        'group:all-sellers': { menuId: null },
      }),
    );
    expect(first.version).toBe(2);
    expect(first.items).toEqual([
      {
        target: `category:${MEAT}`,
        kind: 'category',
        menuId: MEATS,
        includeSubcategories: true,
        includeProducts: true,
        // Kept out of menus, but its page is there.
        status: 'live',
        title: 'Meat',
        path: '/c/meat',
      },
      {
        target: 'group:all-sellers',
        kind: 'group',
        menuId: null,
        includeSubcategories: false,
        includeProducts: false,
        status: 'live',
        title: 'All stores',
        path: null,
      },
      {
        target: `landing-page:${LIVE_PAGE}`,
        kind: 'landing-page',
        menuId: MEATS,
        includeSubcategories: false,
        includeProducts: false,
        status: 'live',
        title: 'Weekend barbecue',
        path: '/l/bbq',
      },
    ]);
    audit.length = 0;
    const moved = await value<MenuPagesView>(
      give(2, { [`landing-page:${LIVE_PAGE}`]: MAIN, 'group:all-sellers': null }),
    );
    expect(moved).toMatchObject({ version: 3, items: [{ menuId: MAIN }] });
    expect(audit).toMatchObject([
      {
        before: { shows: 'menu', menuId: MEATS },
        after: { shows: 'menu', menuId: MAIN, pageKind: 'landing-page', pageId: LIVE_PAGE },
      },
      {
        before: { shows: 'none', menuId: null },
        after: { shows: 'default', pageKind: 'group', pageKey: 'all-sellers', pageId: null },
      },
    ]);
    expect(await view()).toMatchObject({
      menus: [{ pageCount: 1 }, { pageCount: 1 }],
      noMenuPageCount: 0,
    });
  });

  it('refuses a menu that is not published and a page that does not exist, whole', async () => {
    expect(await refusal(give(1, { 'site-page:cart': MEATS, 'site-page:home': DRAFT }))).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'changes[1].choice.menuId', code: 'not-published' }],
    });
    for (const kind of ['category', 'seller', 'brand', 'landing-page']) {
      expect((await refusal(give(1, { [`${kind}:${GONE}`]: MEATS }))).fields).toEqual([
        { path: 'changes[0].target', code: 'not-found' },
      ]);
    }
    expect((await refusal(give(1, { [`landing-page:${ARCHIVED_PAGE}`]: MEATS }))).fields).toEqual([
      { path: 'changes[0].target', code: 'not-found' },
    ]);
    categories = null;
    expect((await refusal(give(1, { [`category:${MEAT}`]: MEATS }))).code).toBe(
      'access.unavailable',
    );
    expect((await view()).version).toBe(1);
  });

  it('labels a plan page open only while a program on it is live', async () => {
    const plan = fakePlanPages();
    plan.state.onAsk = () => expect(units.open).toBe(0);
    deps = plan.into(deps);
    await value(give(1, { 'info-page:club': MEATS }));
    const status = async () =>
      (await value<MenuPagesView>(pagesOf({ menuId: MEATS }))).items.map((row) => row.status);
    expect(await status()).toEqual(['not-live']);
    plan.state.live = true;
    expect(await status()).toEqual(['live']);
  });

  it('labels a page that is not open or is gone, and still lets its choice be removed', async () => {
    await value(
      give(1, {
        [`seller:${STORE}`]: MEATS,
        [`seller:${PAUSED}`]: MEATS,
        [`brand:${BRAND}`]: MEATS,
        [`landing-page:${DRAFT_PAGE}`]: MEATS,
        [`category:${MEAT}`]: MEATS,
        'info-page:help': MEATS,
        'info-page:about': MEATS,
      }),
    );
    const labels = async () =>
      Object.fromEntries(
        (await value<MenuPagesView>(pagesOf({ menuId: MEATS }))).items.map((row) => [
          row.target,
          [row.status, row.title, row.path],
        ]),
      );
    expect(await labels()).toEqual({
      [`seller:${STORE}`]: ['live', 'Al Noor', '/s/al-noor'],
      [`seller:${PAUSED}`]: ['not-live', 'Paused store', null],
      [`brand:${BRAND}`]: ['live', 'Zaytoun', '/brands/zaytoun'],
      // The name of an unpublished page needs the page picker's permission.
      [`landing-page:${DRAFT_PAGE}`]: ['not-live', null, null],
      [`category:${MEAT}`]: ['live', 'Meat', '/c/meat'],
      'info-page:help': ['live', 'Help centre', '/help'],
      'info-page:about': ['not-live', 'About Mondapac', '/about'],
    });
    categories = null;
    expect((await labels())[`category:${MEAT}`]).toEqual(['unknown', null, null]);
    categories = [];
    expect((await labels())[`category:${MEAT}`]).toEqual(['missing', null, null]);
    await value(give(2, { [`category:${MEAT}`]: null }));
    expect(Object.keys(await labels())).toHaveLength(6);
  });

  it('holds 50 pages for a menu and for "No mega menu"', async () => {
    const rows = Array.from({ length: MENU_PAGE_LIMITS.perMenu }, (_, n) => ({
      target: { kind: 'category' as const, key: id(0x1000 + n) },
      menuId: MEATS,
      includeSubcategories: false,
      includeProducts: false,
    }));
    await settings.replaceAssignments(market, [], rows);
    expect((await refusal(give(1, { 'site-page:cart': MEATS }))).code).toBe(
      'storefront.mega-menu-pages-full',
    );
  });

  it('archives a menu only when it is not the default and its pages were confirmed', async () => {
    await value(save(1, true, MAIN));
    await value(give(2, { 'site-page:cart': MEATS, 'group:all-brands': MEATS }));
    expect((await refusal(archive(MAIN))).code).toBe('storefront.mega-menu-is-default');
    expect((await refusal(archive(MEATS))).code).toBe('storefront.mega-menu-in-use');
    // Another page was added since the admin saw the list.
    expect((await refusal(archive(MEATS, { settingsVersion: 2 }))).code).toBe(
      'storefront.conflict',
    );
    expect((await refusal(archive(MEATS, { settingsVersion: 'x' }))).code).toBe(
      'validation.failed',
    );
    audit.length = 0;
    await value(archive(MEATS, { settingsVersion: 3 }));
    expect(audit.map((entry) => entry.action.split('.').at(-1))).toEqual([
      'page-changed',
      'page-changed',
      'archived',
    ]);
    // Its texts leave translation.
    expect(events).toMatchObject([{ aggregateId: MEATS, aggregateVersion: 2 }]);
    expect(await view()).toMatchObject({ version: 4, menus: [{ id: MAIN }] });
    expect((await value<MenuPagesView>(pagesOf({ targets: 'site-page:cart' }))).items).toEqual([]);
    // A menu without pages needs no confirmation and moves no version.
    await value(archive(DRAFT));
    expect((await view()).version).toBe(4);
  });

  it('marks the default menu and counts pages in the list of menus', async () => {
    await value(save(1, true, MAIN));
    await value(give(2, { 'site-page:cart': MEATS }));
    const list = await value<MegaMenuListView>(run(ListStorefrontMegaMenus, reader));
    expect(list.settings).toEqual({ enabled: true, version: 3 });
    expect(list.items.map((row) => [row.name, row.isDefault, row.pageCount])).toEqual([
      ['Main menu', true, 0],
      ['Meat specialists', false, 1],
      ['Ramadan', false, 0],
    ]);
  });

  it('answers the choice of named pages, and refuses a bad query', async () => {
    await value(give(1, { 'site-page:cart': { menuId: null } }));
    expect(
      await value<MenuPagesView>(pagesOf({ targets: 'site-page:cart,site-page:home' })),
    ).toMatchObject({ version: 2, items: [{ target: 'site-page:cart', menuId: null }] });
    expect((await value<MenuPagesView>(pagesOf({ menuId: 'none' }))).items).toHaveLength(1);
    expect((await refusal(pagesOf({ menuId: GONE }))).code).toBe('storefront.mega-menu-not-found');
    for (const [input, path, problem] of [
      [{}, 'menuId', 'required'],
      [{ menuId: MAIN, targets: 'site-page:cart' }, 'menuId', 'not-with-targets'],
      [{ menuId: 'x' }, 'menuId', 'format'],
      [{ targets: ['a'] }, 'targets', 'type'],
      [{ targets: 'cart' }, 'targets', 'enum'],
      [{ targets: Array.from({ length: 101 }, (_, n) => `x:${n}`).join() }, 'targets', 'count'],
      [{ x: 1 }, 'x', 'unknown-field'],
    ] as const) {
      expect(await refusal(pagesOf(input))).toEqual({
        code: 'validation.failed',
        fields: [{ path, code: problem }],
      });
    }
  });

  it('keeps each Market and each permission apart', async () => {
    await value(save(1, true, MAIN));
    await value(give(2, { 'site-page:cart': MEATS }));
    expect(await view(stranger)).toMatchObject({ enabled: false, version: 1, menus: [] });
    expect((await refusal(save(1, true, MAIN, stranger))).fields).toEqual([
      { path: 'defaultMenuId', code: 'not-found' },
    ]);
    expect(
      (await value<MenuPagesView>(pagesOf({ targets: 'site-page:cart' }, stranger))).items,
    ).toEqual([]);
    for (const denied of [
      save(3, false, MAIN, reader),
      give(3, { 'site-page:cart': null }, reader),
    ])
      expect((await refusal(denied)).code).toBe('access.denied');
  });
});
