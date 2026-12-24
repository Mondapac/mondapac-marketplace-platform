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
  STOREFRONT_MEGA_MENU_EDIT,
  STOREFRONT_NAVIGATION_APPROVE,
  STOREFRONT_NAVIGATION_EDIT,
  STOREFRONT_PAGE_READ,
} from '../../contracts/permissions';
import { STOREFRONT_AUDIT_ACTIONS } from '../../domain/audit';
import type { MenuCategory } from '../../domain/link-targets';
import { DEFAULT_SITE_MENUS, SITE_MENUS, type SiteMenu } from '../../domain/site-menu';
import type { PageRecord, PageRepository, VersionRecord } from '../ports/page.repository';
import type { SiteMenuDependencies } from '../storefront-dependencies';
import { ListStorefrontSiteMenuLinkPages } from '../use-cases/list-site-menu-link-pages.use-case';
import { ListStorefrontSiteMenus } from '../use-cases/list-site-menus.use-case';
import { siteMenuAggregateId } from './site-menu-events';
import { PublishStorefrontSiteMenu } from '../use-cases/publish-site-menu.use-case';
import { RestoreStorefrontSiteMenuVersion } from '../use-cases/restore-site-menu-version.use-case';
import { SaveStorefrontSiteMenuDraft } from '../use-cases/save-site-menu-draft.use-case';
import { ViewStorefrontSiteMenu } from '../use-cases/view-site-menu.use-case';
import { MemorySiteMenuStore } from './memory-site-menu-store';
import type { SiteMenuAdminView, SiteMenuListView } from './site-menu-flow';
import { fakePlanPages } from '../fake-plan-pages';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-23T00:00:00Z');
const PUBLISHED_AT = Temporal.Instant.from('2026-12-01T00:00:00Z');
const DRAFTED_AT = Temporal.Instant.from('2026-12-10T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const READER = id<'Account'>(0x0e);
const EDITOR = id<'Account'>(0xed);
const ADMIN = id<'Account'>(0xad);
/** Edits the mega menus only. */
const MEGA = id<'Account'>(0xee);
const OLD_EDITOR = id<'Account'>(0x01);
const OLD_ADMIN = id<'Account'>(0x02);
const MEAT = id<'Category'>(0xc1);
const EMPTY = id<'Category'>(0xc2);
const PAGE = id<'StorefrontPage'>(0xa1);
const ACTIONS = new Set<string>(STOREFRONT_AUDIT_ACTIONS.map((a) => a.action));
const KEYS: Record<string, readonly string[]> = {
  [READER]: [STOREFRONT_PAGE_READ.key],
  [EDITOR]: [STOREFRONT_PAGE_READ.key, STOREFRONT_NAVIGATION_EDIT.key],
  [ADMIN]: [
    STOREFRONT_PAGE_READ.key,
    STOREFRONT_NAVIGATION_EDIT.key,
    STOREFRONT_NAVIGATION_APPROVE.key,
  ],
  [MEGA]: [STOREFRONT_PAGE_READ.key, STOREFRONT_MEGA_MENU_EDIT.key],
};

const link = (key: string, over: Record<string, unknown> = {}) => ({
  id: key,
  label: null,
  icon: null,
  target: { kind: 'site-page', key },
  shown: true,
  ...over,
});
const left = (...items: unknown[]) => ({ items, showMoreAfter: null });

/** The older navigation page's lists, as its form saves them (new entry ids on every save). */
let entryNumber = 0;
const navigation = (lists: { rail?: [string, string][]; categories?: string[] }) => {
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
    'drawer-categories': (lists.categories ?? []).map((categoryId) =>
      entry('nav-category', { categoryId }),
    ),
  };
};

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('storefront site menus in market %s (other market %s)', (code, otherCode) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(otherCode, 'default');
  const gate = createUseCaseGate(markets, {
    check: (context: CallContext, declaration: AccessDeclaration) => {
      const actor = context.actor;
      const held = actor.kind === 'authenticated' ? (KEYS[actor.accountId] ?? []) : [];
      const rule = declaration.rule;
      const allowed = rule.kind !== 'permissions' || rule.allOf.every((key) => held.includes(key));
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
      `site-menus-${accountId.slice(-4)}-abcd`,
    );
  const reader = actorIn(market, READER);
  const editor = actorIn(market, EDITOR);
  const admin = actorIn(market, ADMIN);
  const megaEditor = actorIn(market, MEGA);
  const stranger = actorIn(other, ADMIN);

  let store: MemorySiteMenuStore;
  let audit: AuditEntry[];
  let units: FakeUnitOfWork;
  let categories: MenuCategory[] | null;
  /** The older navigation page of this Market: its placements, or null for none. */
  let older: { published: unknown; draft: unknown };
  let open: Set<SiteMenu>;
  let blockedTerms: readonly string[];
  let deps: SiteMenuDependencies;
  let events: {
    readonly type: string;
    readonly aggregateId: string;
    readonly aggregateVersion: number;
  }[];

  beforeEach(() => {
    store = new MemorySiteMenuStore();
    audit = [];
    units = new FakeUnitOfWork();
    categories = [
      { id: MEAT, parentId: null, slug: 'meat', name: 'Meat', inMenu: true },
      { id: EMPTY, parentId: null, slug: 'empty', name: 'Empty', inMenu: false },
    ];
    older = { published: null, draft: null };
    open = new Set(SITE_MENUS);
    blockedTerms = [];
    events = [];
    const version = (placements: unknown, over: Partial<VersionRecord>) =>
      placements === null
        ? null
        : ({
            placements,
            updatedAt: DRAFTED_AT,
            updatedBy: OLD_EDITOR,
            publishedAt: null,
            publishedBy: null,
            ...over,
          } as VersionRecord);
    const here = (target: MarketContext) => target.marketId === market.marketId;
    deps = {
      unitOfWork: units,
      siteMenus: store,
      openMenus: open,
      menuTargets: {
        categories: () => {
          expect(units.open).toBe(0);
          return Promise.resolve(categories);
        },
        publishedProducts: () => Promise.resolve(new Set()),
        sellers: () => Promise.resolve(new Map()),
        brands: () => Promise.resolve(new Map()),
      },
      pages: {
        findSystemPage: (target: MarketContext, key: string) =>
          Promise.resolve(
            here(target) &&
              key === 'navigation' &&
              (older.published !== null || older.draft !== null)
              ? ({ id: PAGE, templateKey: 'system.navigation' } as PageRecord)
              : null,
          ),
        findPublished: () =>
          Promise.resolve(
            version(older.published, { publishedAt: PUBLISHED_AT, publishedBy: OLD_ADMIN }),
          ),
        findDraft: () => Promise.resolve(version(older.draft, {})),
        publishedSystemKeys: () => Promise.resolve([]),
        liveLandingSlugs: () => Promise.resolve(new Map()),
        listPages: () =>
          Promise.resolve([
            {
              id: PAGE,
              kind: 'dynamic',
              slug: 'secret-sale',
              title: 'Secret sale',
              archivedAt: null,
            } as PageRecord,
          ]),
        summaries: () =>
          Promise.resolve([
            { pageId: PAGE, draftVersionNo: 1, publishedVersionNo: null, publishedAt: null },
          ]),
      } as unknown as PageRepository,
      blockedWords: { termsFor: () => blockedTerms },
      actors: {
        labelsOf: (_context, ids) =>
          Promise.resolve(
            new Map(ids.map((entry) => [entry, { kind: 'member', displayName: entry.slice(-2) }])),
          ),
      },
      audit: {
        record: (_c: CallContext, entry: AuditEntry) => {
          if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown ${entry.action}`);
          audit.push(entry);
          return Promise.resolve();
        },
      },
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
    d: SiteMenuDependencies,
  ) => { execute(c: CallContext, i: never): Promise<unknown> };
  const run = (type: Runnable, context: CallContext, input?: unknown) =>
    new type(gate, deps).execute(context, input as never) as Promise<Answer>;
  const value = async <T = SiteMenuAdminView>(promise: Promise<Answer>): Promise<T> => {
    const result = await promise;
    if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
    return result.value as T;
  };
  const refusal = async (promise: Promise<Answer>) => {
    const result = await promise;
    if (result.ok) throw new Error('expected a refusal');
    return result.error as { code: string; fields?: { path: string; code: string }[] };
  };
  const view = (menu: unknown = 'left', context = reader) =>
    run(ViewStorefrontSiteMenu, context, { menu });
  const save = (
    expectedVersion: number,
    document: unknown,
    menu: unknown = 'left',
    context = editor,
  ) => run(SaveStorefrontSiteMenuDraft, context, { menu, body: { expectedVersion, document } });
  const publish = (expectedVersion: number, menu: unknown = 'left', context = admin) =>
    run(PublishStorefrontSiteMenu, context, { menu, body: { expectedVersion } });
  const restore = (expectedVersion: number, version: number, menu: unknown = 'left') =>
    run(RestoreStorefrontSiteMenuVersion, editor, { menu, body: { expectedVersion, version } });
  const list = () => value<SiteMenuListView>(run(ListStorefrontSiteMenus, reader));

  it('starts from the default menus, saves, publishes and restores each menu alone', async () => {
    const start = await value(view());
    expect(start).toMatchObject({ version: 0, status: 'default', published: null, versions: [] });
    expect(start.draft).toEqual({
      document: DEFAULT_SITE_MENUS.left,
      changedAt: null,
      changedBy: null,
    });

    const saved = await value(save(0, left(link('offers'))));
    expect(saved).toMatchObject({ version: 1, status: 'draft', hasDraftChanges: true });
    const live = await value(publish(1));
    expect(live).toMatchObject({ version: 2, status: 'published', hasDraftChanges: false });
    expect(live.published?.document).toEqual(left(link('offers')));
    await value(save(2, left(link('offers'), link('sellers'))));
    await value(publish(3));
    const restored = await value(restore(4, 2));
    expect(restored).toMatchObject({ version: 5, status: 'changed' });
    expect(restored.published?.version).toBe(4);
    expect(restored.draft.document).toEqual(left(link('offers')));
    const again = await value(publish(5));
    expect(again.versions.map(({ version, restoredFrom }) => [version, restoredFrom])).toEqual([
      [6, 2],
      [4, null],
      [2, null],
    ]);
    expect(again.versions[1]!.changes).toMatchObject({ added: 1, removed: 0 });

    expect((await list()).items).toMatchObject([
      { menu: 'left', status: 'published', version: 6, counts: { links: 1, categories: null } },
      { menu: 'browse', status: 'default', version: 0, updatedAt: null, updatedBy: null },
    ]);
    expect(audit.map(({ action, targetId }) => [action, targetId])).toEqual([
      ['storefront.site-menu.draft-saved', 'left'],
      ['storefront.site-menu.published', 'left'],
      ['storefront.site-menu.draft-saved', 'left'],
      ['storefront.site-menu.published', 'left'],
      ['storefront.site-menu.restored', 'left'],
      ['storefront.site-menu.published', 'left'],
    ]);
    expect(store.rows(other, 'left')).toEqual([]);
    // Each publish, and only a publish, sends the menu's words to translation.
    expect(events.map(({ type, aggregateVersion }) => [type, aggregateVersion])).toEqual([
      ['storefront.site-menu-texts-changed.v1', 2],
      ['storefront.site-menu-texts-changed.v1', 4],
      ['storefront.site-menu-texts-changed.v1', 6],
    ]);
    expect(new Set(events.map((event) => event.aggregateId))).toEqual(
      new Set([siteMenuAggregateId(market, 'left')]),
    );
    expect(siteMenuAggregateId(market, 'browse')).not.toBe(siteMenuAggregateId(market, 'left'));
    expect(siteMenuAggregateId(other, 'left')).not.toBe(siteMenuAggregateId(market, 'left'));
  });

  it('refuses a stale version, an empty publish and a version that was never published', async () => {
    expect((await refusal(publish(0))).code).toBe('storefront.nothing-to-publish');
    await value(save(0, left(link('offers'))));
    expect((await refusal(save(0, left(link('sellers'))))).code).toBe('storefront.conflict');
    expect((await refusal(restore(1, 1))).code).toBe('storefront.version-not-found');
    expect((await refusal(restore(1, 9))).code).toBe('storefront.version-not-found');
    await value(publish(1));
    expect((await refusal(publish(2))).code).toBe('storefront.nothing-to-publish');
    // The same document again is no version.
    expect(await value(save(2, left(link('offers'))))).toMatchObject({ version: 2 });
    expect(store.rows(market, 'left')).toHaveLength(2);
  });

  it('answers a write that lost the race with a conflict', async () => {
    store.append = () => Promise.resolve(false);
    expect((await refusal(save(0, left(link('offers'))))).code).toBe('storefront.conflict');
    expect(audit).toEqual([]);
  });

  it('checks the document, the body and the menu', async () => {
    const bad = await refusal(save(0, left(link('nowhere', { label: 'Nowhere' }))));
    expect(bad).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'document.items[0].target.key', code: 'enum' }],
    });
    expect((await refusal(save(0, DEFAULT_SITE_MENUS.browse))).code).toBe('validation.failed');
    for (const menu of ['popular', '', null, { menu: 'left' }]) {
      expect((await refusal(view(menu))).code).toBe('storefront.site-menu-not-found');
      expect((await refusal(save(0, left(), menu))).code).toBe('storefront.site-menu-not-found');
    }
  });

  it('refuses every write of a menu still edited in the older form', async () => {
    open.delete('left');
    older.published = navigation({ rail: [['Offers', 'offers']] });
    older.draft = navigation({ rail: [['Sellers', 'sellers']] });
    for (const write of [save(2, left(link('offers'))), publish(2), restore(2, 1)]) {
      expect((await refusal(write)).code).toBe('storefront.site-menu-not-open');
    }
    expect(store.rows(market, 'left')).toEqual([]);
    expect(await value(view())).toMatchObject({ open: false, version: 2 });
    // The other menu is on its own.
    expect(await value(save(1, DEFAULT_SITE_MENUS.browse, 'browse'))).toMatchObject({ open: true });
  });

  it('needs the permission of each step', async () => {
    await value(save(0, left(link('offers'))));
    for (const denied of [
      save(1, left(), 'left', reader),
      publish(1, 'left', editor),
      save(1, left(), 'left', megaEditor),
      run(ListStorefrontSiteMenuLinkPages, reader, {}),
      run(ListStorefrontSiteMenuLinkPages, megaEditor, {}),
      view('left', testCallContext(market, 'anonymous')),
    ]) {
      expect((await refusal(denied)).code).toMatch(/^access\./u);
    }
  });

  it('lets an editor of these menus search the pages, and nothing about mega menus', async () => {
    const found = await value<{ items: unknown[] }>(
      run(ListStorefrontSiteMenuLinkPages, editor, { q: 'secret' }),
    );
    expect(found.items).toEqual([
      expect.objectContaining({ ref: `landing-page:${PAGE}`, title: 'Secret sale', live: false }),
    ]);
    expect(
      await refusal(run(ListStorefrontSiteMenuLinkPages, editor, { use: 'shown-on' })),
    ).toEqual({ code: 'validation.failed', fields: [{ path: 'use', code: 'unknown-field' }] });
  });

  it('asks whether an entry is live on every read, and never guesses', async () => {
    const category = (key: string, categoryId: string) => ({
      id: key,
      categoryId,
      label: null,
      shown: true,
    });
    await value(
      save(
        0,
        {
          shortcuts: [link('offers'), link('new')],
          categories: { automatic: false, items: [category('meat', MEAT), category('old', EMPTY)] },
        },
        'browse',
      ),
    );
    expect((await value(view('browse'))).linkStatus).toEqual({
      offers: 'live',
      new: 'page-not-live',
      meat: 'live',
      old: 'category-hidden',
    });
    categories = null;
    expect((await value(view('browse'))).linkStatus).toMatchObject({ meat: 'unknown' });
  });

  it('says a link to a plan page is live only while a program on it is', async () => {
    const plan = fakePlanPages();
    plan.state.onAsk = () => expect(units.open).toBe(0);
    deps = plan.into(deps);
    const target = { kind: 'info-page', key: 'club' };
    await value(save(0, left(link('offers'), link('club', { target }))));
    expect((await value(view())).linkStatus).toMatchObject({ club: 'page-not-live' });
    plan.state.live = true;
    expect((await value(view())).linkStatus).toMatchObject({ club: 'live' });
  });

  it('names the labels that hold a blocked word by path only', async () => {
    blockedTerms = ['badword'];
    const saved = await value(save(0, left(link('offers', { label: 'Badword deals' }))));
    expect(saved.blockedFields).toEqual(['items[0].label']);
  });

  describe('a menu that has no version of its own', () => {
    it('reads the published navigation page as version 1, the same on every read', async () => {
      older.published = navigation({ rail: [['Sellers', 'sellers']], categories: [MEAT] });
      const first = await value(view());
      expect(first).toMatchObject({ version: 1, status: 'published', hasDraftChanges: false });
      expect(first.draft.document).toEqual(left(link('sellers')));
      expect(first.draft.changedAt).toEqual(PUBLISHED_AT);
      expect(first.draft.changedBy).toEqual({ displayName: OLD_ADMIN.slice(-2) });
      expect(await value(view())).toEqual(first);
      expect((await list()).items[1]).toMatchObject({ counts: { links: 4, categories: 1 } });
      // Reading stores nothing.
      expect(store.rows(market, 'left')).toEqual([]);
      expect(audit).toEqual([]);
    });

    it('reads a draft that changes this menu, and not one that changes another', async () => {
      older.published = navigation({ rail: [['Sellers', 'sellers']] });
      older.draft = navigation({ rail: [['Sellers', 'sellers']], categories: [MEAT] });
      expect(await value(view('left'))).toMatchObject({ version: 1, status: 'published' });
      expect(await value(view('browse'))).toMatchObject({ version: 2, status: 'changed' });
    });

    it('publishes a draft that was never approved, and stores it first', async () => {
      older.draft = navigation({ rail: [['Offers', 'offers']] });
      expect(await value(view())).toMatchObject({ version: 1, status: 'draft', published: null });
      expect(await value(view('browse'))).toMatchObject({ version: 0, status: 'default' });
      const live = await value(publish(1));
      expect(live).toMatchObject({ version: 2, status: 'published' });
      expect(store.rows(market, 'left')).toMatchObject([
        { version: 1, kind: 'draft', changedBy: OLD_EDITOR, changedAt: DRAFTED_AT },
        { version: 2, kind: 'published', changedBy: ADMIN, changedAt: T0 },
      ]);
    });

    it('stores its history with the first save, so what buyers see stays and can return', async () => {
      older.published = navigation({ rail: [['Sellers', 'sellers']] });
      older.draft = navigation({ rail: [['Offers', 'offers']] });
      expect((await refusal(save(0, left()))).code).toBe('storefront.conflict');
      const saved = await value(save(2, left(link('home'))));
      expect(saved).toMatchObject({ version: 3, status: 'changed' });
      expect(saved.published).toMatchObject({ version: 1, publishedAt: PUBLISHED_AT });
      expect(saved.published?.document).toEqual(left(link('sellers')));
      expect(store.rows(market, 'left').map(({ version, kind }) => [version, kind])).toEqual([
        [1, 'published'],
        [2, 'draft'],
        [3, 'draft'],
      ]);
      // From here on the older page says nothing about this menu; the other one still follows it.
      older.published = navigation({ rail: [['Home', 'home']], categories: [MEAT] });
      older.draft = null;
      expect((await value(view())).published?.document).toEqual(left(link('sellers')));
      expect(await value(view('browse'))).toMatchObject({ version: 1, status: 'published' });
      expect(await value(restore(3, 1))).toMatchObject({ version: 4 });
      expect(audit).toHaveLength(2);
    });

    it('restores the converted published version in one step', async () => {
      older.published = navigation({ rail: [['Sellers', 'sellers']] });
      older.draft = navigation({ rail: [['Offers', 'offers']] });
      const restored = await value(restore(2, 1));
      expect(restored).toMatchObject({ version: 3 });
      expect(restored.draft.document).toEqual(left(link('sellers')));
      expect(store.rows(market, 'left').at(-1)).toMatchObject({ restoredFrom: 1 });
    });

    it('stores nothing when the save changes nothing', async () => {
      older.published = navigation({ rail: [['Sellers', 'sellers']] });
      expect(await value(save(1, left(link('sellers'))))).toMatchObject({ version: 1 });
      expect(store.rows(market, 'left')).toEqual([]);
    });
  });

  it('passes over a damaged row, for the draft and for what is published', async () => {
    await value(save(0, left(link('offers'))));
    await value(publish(1));
    const rows = { restoredFrom: null, changedAt: T0, changedBy: ADMIN, document: null };
    await store.append(market, 'left', { ...rows, version: 3, kind: 'published' });
    const seen = await value(view());
    expect(seen.published?.version).toBe(2);
    expect(seen.draft.document).toEqual(left(link('offers')));
    expect(await value(save(3, left(link('offers'))))).toMatchObject({ version: 4 });
  });

  it('keeps the menus of another Market apart', async () => {
    older.published = navigation({ rail: [['Sellers', 'sellers']] });
    await value(save(1, left(link('home'))));
    expect(await value(view('left', stranger))).toMatchObject({ version: 0, status: 'default' });
  });
});
