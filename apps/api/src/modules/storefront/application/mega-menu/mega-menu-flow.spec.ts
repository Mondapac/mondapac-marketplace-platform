import { parseId, Temporal, uuidV7 } from '@mondapac/shared-kernel';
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
  STOREFRONT_MEGA_MENU_PUBLISH,
  STOREFRONT_MEGA_MENU_READ,
} from '../../contracts/permissions';
import { STOREFRONT_AUDIT_ACTIONS } from '../../domain/audit';
import { MENU_LIMITS } from '../../domain/mega-menu';
import { type MenuCategory } from '../../domain/link-targets';
import type { PageRecord, PageRepository, VersionSummary } from '../ports/page.repository';
import type { SlideImageStore } from '../ports/slide-image.store';
import type { MegaMenuDependencies } from '../storefront-dependencies';
import { ArchiveStorefrontMegaMenu } from '../use-cases/archive-mega-menu.use-case';
import { CreateStorefrontMegaMenu } from '../use-cases/create-mega-menu.use-case';
import { ListStorefrontLinkPages } from '../use-cases/list-link-pages.use-case';
import { ListStorefrontMegaMenus } from '../use-cases/list-mega-menus.use-case';
import { PublishStorefrontMegaMenu } from '../use-cases/publish-mega-menu.use-case';
import { RenameStorefrontMegaMenu } from '../use-cases/rename-mega-menu.use-case';
import { RestoreStorefrontMegaMenuVersion } from '../use-cases/restore-mega-menu-version.use-case';
import { SaveStorefrontMegaMenuDraft } from '../use-cases/save-mega-menu-draft.use-case';
import { ViewStorefrontMegaMenu } from '../use-cases/view-mega-menu.use-case';
import { MemoryMegaMenuSettingsStore } from './memory-mega-menu-settings-store';
import { MemoryMegaMenuStore } from './memory-mega-menu-store';
import type { MegaMenuAdminView, MegaMenuListView, MenuPageChoicesView } from './mega-menu-flow';
import { fakePlanPages } from '../fake-plan-pages';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-23T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const READER = id<'Account'>(0x0e);
const EDITOR = id<'Account'>(0xed);
const ADMIN = id<'Account'>(0xad);
const MEAT = id<'Category'>(0xc1);
const LAMB = id<'Product'>(0xb1);
const IMAGE = id<'SlideImage'>(0x51);
const LIVE_PAGE = id<'StorefrontPage'>(0xa1);
const DRAFT_PAGE = id<'StorefrontPage'>(0xa2);
const ARCHIVED_PAGE = id<'StorefrontPage'>(0xa3);
const ACTIONS = new Set<string>(STOREFRONT_AUDIT_ACTIONS.map((a) => a.action));
const KEYS: Record<string, readonly string[]> = {
  [READER]: [STOREFRONT_MEGA_MENU_READ.key],
  [EDITOR]: [STOREFRONT_MEGA_MENU_READ.key, STOREFRONT_MEGA_MENU_EDIT.key],
  [ADMIN]: [
    STOREFRONT_MEGA_MENU_READ.key,
    STOREFRONT_MEGA_MENU_EDIT.key,
    STOREFRONT_MEGA_MENU_PUBLISH.key,
  ],
};

const landing = (pageId: Id<'StorefrontPage'>, title: string, archived = false): PageRecord => ({
  id: pageId,
  kind: 'dynamic',
  systemKey: null,
  slug: title.toLowerCase().replaceAll(' ', '-'),
  templateKey: 'landing',
  title,
  seo: {},
  linked: null,
  startsAt: null,
  endsAt: null,
  archivedAt: archived ? T0 : null,
  archivedRedirect: null,
  createdAt: T0,
  updatedAt: T0,
});

const link = (key: string, target: Record<string, unknown>, label: string | null = null) => ({
  id: key,
  label,
  shown: true,
  target,
  panel: null,
});
const menu = (...items: unknown[]) => ({ items });
const OFFERS = link('offers', { kind: 'site-page', key: 'offers' });

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('storefront mega menus in market %s (other market %s)', (code, otherCode) => {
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
      `menus-${accountId.slice(-4)}-abcd`,
    );
  const reader = actorIn(market, READER);
  const editor = actorIn(market, EDITOR);
  const admin = actorIn(market, ADMIN);
  const stranger = actorIn(other, ADMIN);

  let store: MemoryMegaMenuStore;
  let audit: AuditEntry[];
  let events: { readonly aggregateId: string; readonly aggregateVersion: number }[];
  let units: FakeUnitOfWork;
  let categories: MenuCategory[] | null;
  let products: Set<string> | null;
  let infoPages: string[];
  let pages: PageRecord[];
  let published: Id<'StorefrontPage'>[];
  let blockedTerms: readonly string[];
  let namesFail: boolean;
  let deps: MegaMenuDependencies;

  beforeEach(() => {
    store = new MemoryMegaMenuStore();
    audit = [];
    events = [];
    units = new FakeUnitOfWork();
    categories = [{ id: MEAT, parentId: null, slug: 'meat', name: 'Meat', inMenu: true }];
    products = new Set([LAMB]);
    infoPages = ['help'];
    pages = [
      landing(LIVE_PAGE, 'Ramadan table'),
      landing(DRAFT_PAGE, 'Eid gifts'),
      landing(ARCHIVED_PAGE, 'Old sale', true),
    ];
    published = [LIVE_PAGE, ARCHIVED_PAGE];
    blockedTerms = [];
    namesFail = false;
    let next = 0;
    deps = {
      unitOfWork: units,
      menus: store,
      menuSettings: new MemoryMegaMenuSettingsStore(),
      menuTargets: {
        categories: () => {
          expect(units.open).toBe(0);
          return Promise.resolve(categories);
        },
        publishedProducts: (_context, ids) => {
          expect(units.open).toBe(0);
          return Promise.resolve(
            products === null ? null : new Set(ids.filter((entry) => products!.has(entry))),
          );
        },
        sellers: () => Promise.resolve(new Map()),
        brands: () => Promise.resolve(new Map()),
      },
      pages: {
        publishedSystemKeys: (_m: MarketContext, keys: readonly string[]) =>
          Promise.resolve(infoPages.filter((key) => keys.includes(key))),
        listPages: () => Promise.resolve(pages),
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
      slideImages: {
        existing: (_m: MarketContext, ids: readonly string[]) =>
          Promise.resolve(
            new Map(ids.filter((entry) => entry === IMAGE).map((e) => [e, { hasMobile: false }])),
          ),
      } as unknown as SlideImageStore,
      blockedWords: { termsFor: () => blockedTerms },
      actors: {
        labelsOf: (_context, ids) =>
          namesFail
            ? Promise.reject(new Error('identity down'))
            : Promise.resolve(
                new Map(ids.map((entry) => [entry, { kind: 'member', displayName: 'Sara' }])),
              ),
      },
      audit: {
        record: (_c: CallContext, entry: AuditEntry) => {
          if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown ${entry.action}`);
          audit.push(entry);
          return Promise.resolve();
        },
      },
      ids: { next: () => uuidV7(Date.now() + next++, new Uint8Array(10)) as never },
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
  const value = async <T = MegaMenuAdminView>(promise: Promise<Answer>): Promise<T> => {
    const result = await promise;
    if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
    return result.value as T;
  };
  const refusal = async (promise: Promise<Answer>) => {
    const result = await promise;
    if (result.ok) throw new Error('expected a refusal');
    return result.error as { code: string; fields?: { path: string; code: string }[] };
  };
  const create = (start: unknown = { kind: 'empty' }, context = editor, name = 'Main menu') =>
    run(CreateStorefrontMegaMenu, context, { name, start });
  const view = (menuId: string, context = reader) =>
    run(ViewStorefrontMegaMenu, context, { id: menuId });
  const save = (menuId: string, expectedVersion: number, document: unknown, context = editor) =>
    run(SaveStorefrontMegaMenuDraft, context, { id: menuId, body: { expectedVersion, document } });
  const publish = (menuId: string, expectedVersion: number, context = admin) =>
    run(PublishStorefrontMegaMenu, context, { id: menuId, body: { expectedVersion } });
  const restore = (menuId: string, expectedVersion: number, version: number, context = admin) =>
    run(RestoreStorefrontMegaMenuVersion, context, {
      id: menuId,
      body: { expectedVersion, version },
    });
  const archive = (menuId: string, expectedVersion: number, context = admin) =>
    run(ArchiveStorefrontMegaMenu, context, { id: menuId, body: { expectedVersion } });
  const list = (context = reader) => value<MegaMenuListView>(run(ListStorefrontMegaMenus, context));

  it('creates, saves, publishes and restores; every step is a version and is audited', async () => {
    const created = await value(create());
    expect(created).toMatchObject({ version: 1, status: 'draft', published: null });
    expect(created.draft.changedBy).toEqual({ displayName: 'Sara' });

    const saved = await value(save(created.id, 1, menu(OFFERS)));
    expect(saved).toMatchObject({ version: 2, hasDraftChanges: true, status: 'draft' });
    const live = await value(publish(created.id, 2));
    expect(live).toMatchObject({ version: 3, status: 'published', hasDraftChanges: false });
    expect(live.published?.document).toEqual(menu(OFFERS));

    const two = menu(OFFERS, link('lamb', { kind: 'product', id: LAMB }));
    await value(save(created.id, 3, two));
    expect((await list()).items).toMatchObject([
      { name: 'Main menu', status: 'changed', itemCount: 2, publishedVersion: 3 },
    ]);
    await value(publish(created.id, 4));
    const restored = await value(restore(created.id, 5, 3));
    expect(restored.draft.document).toEqual(menu(OFFERS));
    // Buyers still see version 5 until the restored draft is published.
    expect(restored.published?.version).toBe(5);
    const again = await value(publish(created.id, 6));
    expect(again.versions.map((v) => [v.version, v.restoredFrom, v.changes])).toEqual([
      [7, 3, { added: 0, removed: 1, changed: 0, reordered: false }],
      [5, null, { added: 1, removed: 0, changed: 0, reordered: false }],
      [3, null, { added: 1, removed: 0, changed: 0, reordered: false }],
    ]);
    expect(audit.map((entry) => entry.action.split('.').at(-1))).toEqual([
      'created',
      'draft-saved',
      'published',
      'draft-saved',
      'published',
      'restored',
      'published',
    ]);
    expect(JSON.stringify(audit)).not.toContain('Main menu');
    // Each publish, and nothing else, sends the texts to translation.
    expect(events.map((event) => event.aggregateVersion)).toEqual([3, 5, 7]);
    expect(events.every((event) => event.aggregateId === created.id)).toBe(true);
    // No account id leaves the server.
    expect(JSON.stringify(again)).not.toContain(ADMIN);
  });

  it('refuses a change from a stale version and appends nothing', async () => {
    const { id: menuId } = await value(create());
    await value(save(menuId, 1, menu(OFFERS)));
    for (const late of [
      save(menuId, 1, menu()),
      publish(menuId, 1),
      restore(menuId, 1, 1),
      archive(menuId, 1),
    ]) {
      expect((await refusal(late)).code).toBe('storefront.conflict');
    }
    expect((await value(view(menuId))).version).toBe(2);
  });

  it('changes nothing when the same document is saved again', async () => {
    const { id: menuId } = await value(create());
    await value(save(menuId, 1, menu(OFFERS)));
    audit.length = 0;
    expect((await value(save(menuId, 2, menu(OFFERS)))).version).toBe(2);
    expect(audit).toEqual([]);
  });

  it('asks whether an entry is live on every read, with no new version', async () => {
    const { id: menuId } = await value(create());
    const document = menu(
      link('meat', { kind: 'category', id: MEAT }),
      link('lamb', { kind: 'product', id: LAMB }),
      link('page', { kind: 'landing-page', id: LIVE_PAGE }),
      link('help', { kind: 'info-page', key: 'help' }),
    );
    const first = await value(save(menuId, 1, document));
    expect(first.linkStatus).toEqual({ meat: 'live', lamb: 'live', page: 'live', help: 'live' });
    await value(publish(menuId, 2));

    categories = [{ ...categories![0]!, inMenu: false }];
    products = new Set();
    published = [];
    infoPages = [];
    const later = await value(view(menuId));
    expect(later.version).toBe(3);
    expect(later.linkStatus).toEqual({
      meat: 'category-hidden',
      lamb: 'product-not-live',
      page: 'page-not-live',
      help: 'page-not-live',
    });
    // The stored document never holds a status.
    expect(JSON.stringify(store.rows.get(menuId)!.versions)).not.toMatch(/live|hidden/u);

    categories = null;
    products = null;
    expect((await value(view(menuId))).linkStatus).toMatchObject({
      meat: 'unknown',
      lamb: 'unknown',
    });
  });

  it('publishes a menu with an entry that is not live, but not one that lacks something', async () => {
    const { id: menuId } = await value(create());
    expect(await refusal(publish(menuId, 1))).toEqual({
      code: 'storefront.mega-menu-incomplete',
      fields: [{ path: 'items', code: 'incomplete' }],
    });
    products = new Set();
    await value(save(menuId, 1, menu(link('lamb', { kind: 'product', id: LAMB }))));
    expect((await value(publish(menuId, 2))).linkStatus).toEqual({ lamb: 'product-not-live' });
    expect((await refusal(publish(menuId, 3))).code).toBe('storefront.nothing-to-publish');
  });

  it('refuses a picture that is not in the library and an unsafe document', async () => {
    const { id: menuId } = await value(create());
    const tiles = (ref: string) =>
      menu({
        ...OFFERS,
        panel: {
          kind: 'tiles',
          tiles: [
            { id: 't', label: null, target: OFFERS.target, image: { ref, alt: 'A picture' } },
          ],
        },
      });
    expect(await refusal(save(menuId, 1, tiles(id(0x52))))).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'document.items[0].panel.tiles[0].image.ref', code: 'not-found' }],
    });
    await value(save(menuId, 1, tiles(IMAGE)));
    const script = link('x', { kind: 'external', url: 'javascript:alert(1)', newTab: false }, 'X');
    expect(await refusal(save(menuId, 2, menu(script)))).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'document.items[0].target.url', code: 'format' }],
    });
  });

  it('warns on a blocked word by path only', async () => {
    blockedTerms = ['casino'];
    const { id: menuId } = await value(create());
    const saved = await value(save(menuId, 1, menu({ ...OFFERS, label: 'Casino night' })));
    expect(saved.blockedFields).toEqual(['items[0].label']);
  });

  it('starts from the category tree or from a copy of another menu', async () => {
    const tree = await value(create({ kind: 'categories' }));
    expect(tree.draft.document.items).toMatchObject([{ target: { kind: 'category', id: MEAT } }]);
    const copy = await value(create({ kind: 'copy', menuId: tree.id }, editor, 'Second'));
    expect(copy.id).not.toBe(tree.id);
    expect(copy.draft.document).toEqual(tree.draft.document);
    expect((await refusal(create({ kind: 'copy', menuId: id(0x99) }))).code).toBe(
      'storefront.mega-menu-not-found',
    );
    expect((await refusal(create({ kind: 'copy' }))).fields).toEqual([
      { path: 'start.menuId', code: 'required' },
    ]);
    categories = null;
    expect((await refusal(create({ kind: 'categories' }))).code).toBe('access.unavailable');
  });

  it('holds at most 30 menus; an archived one frees its place and is not found', async () => {
    const first = await value(create());
    for (let n = 1; n < MENU_LIMITS.menus; n += 1) await value(create());
    expect((await refusal(create())).code).toBe('storefront.mega-menus-full');
    expect(
      await run(ArchiveStorefrontMegaMenu, admin, {
        id: first.id,
        body: { expectedVersion: 1 },
      }),
    ).toMatchObject({ ok: true });
    expect((await refusal(view(first.id))).code).toBe('storefront.mega-menu-not-found');
    await value(create());
  });

  it('stops drafts at the version limit and still lets the last draft be published', async () => {
    const { id: menuId } = await value(create());
    const row = store.rows.get(menuId)!;
    const last = MENU_LIMITS.versions - 2;
    row.menu = { ...row.menu, version: last };
    row.versions.push({ ...row.versions[0]!, version: last });
    await value(save(menuId, last, menu(OFFERS)));
    expect((await refusal(save(menuId, last + 1, menu()))).code).toBe(
      'storefront.mega-menu-version-limit',
    );
    expect((await value(publish(menuId, last + 1))).version).toBe(MENU_LIMITS.versions);
  });

  it('renames without a version', async () => {
    const { id: menuId } = await value(create());
    const rename = (name: unknown) =>
      run(RenameStorefrontMegaMenu, editor, { id: menuId, body: { name } });
    expect(await value(rename('Ramadan'))).toMatchObject({ name: 'Ramadan', version: 1 });
    expect((await refusal(rename(''))).fields).toEqual([{ path: 'name', code: 'required' }]);
  });

  it('keeps each Market and each permission apart', async () => {
    const { id: menuId } = await value(create());
    expect((await list(stranger)).items).toEqual([]);
    expect((await refusal(view(menuId, stranger))).code).toBe('storefront.mega-menu-not-found');
    expect((await refusal(save(menuId, 1, menu(), stranger))).code).toBe(
      'storefront.mega-menu-not-found',
    );
    for (const denied of [
      create({ kind: 'empty' }, reader),
      save(menuId, 1, menu(), reader),
      run(ListStorefrontLinkPages, reader, {}),
      publish(menuId, 1, editor),
      restore(menuId, 1, 1, editor),
      archive(menuId, 1, editor),
    ]) {
      expect((await refusal(denied)).code).toBe('access.denied');
    }
  });

  it('knows a plan page as open only while a program on it is live', async () => {
    const plan = fakePlanPages();
    plan.state.onAsk = () => expect(units.open).toBe(0);
    deps = plan.into(deps);
    const { id: menuId } = await value(create());
    await value(save(menuId, 1, menu(link('club', { kind: 'info-page', key: 'club' }))));
    const facts = async () => [
      (await value(view(menuId))).linkStatus['club'],
      (
        await value<MenuPageChoicesView>(run(ListStorefrontLinkPages, editor, { q: '/club' }))
      ).items.map((page) => [page.ref, page.title, page.live]),
    ];
    expect(await facts()).toEqual(['page-not-live', [['info-page:club', 'Buyer club', false]]]);
    plan.state.live = true;
    expect(await facts()).toEqual(['live', [['info-page:club', 'Buyer club', true]]]);
  });

  it('leaves names out when identity cannot answer, and never serves a damaged version', async () => {
    const { id: menuId } = await value(create());
    await value(save(menuId, 1, menu(OFFERS)));
    await value(publish(menuId, 2));
    namesFail = true;
    const row = store.rows.get(menuId)!;
    row.versions[2] = { ...row.versions[2]!, document: null };
    const current = await value(view(menuId));
    expect(current.draft.changedBy).toEqual({ displayName: null });
    expect(current.published).toBeNull();
    expect(current.draft.document).toEqual({ items: [] });
  });

  describe('the pages a menu may link to', () => {
    const choices = (input: unknown) =>
      value<MenuPageChoicesView>(run(ListStorefrontLinkPages, editor, input));

    it('searches the title and the address, a page at a time, without archived pages', async () => {
      const all = await choices({});
      expect(all.items).toHaveLength(20);
      expect(all.hasNext).toBe(true);
      const second = await choices({ page: '2' });
      expect(second.items.at(-1)).toEqual({
        ref: `landing-page:${LIVE_PAGE}`,
        kind: 'landing-page',
        key: LIVE_PAGE,
        title: 'Ramadan table',
        path: '/l/ramadan-table',
        live: true,
      });
      expect(all.total).toBe(20 + second.items.length);
      expect((await choices({ q: 'eid' })).items).toMatchObject([
        { title: 'Eid gifts', live: false },
      ]);
      expect((await choices({ q: '/offers' })).items).toMatchObject([{ ref: 'site-page:offers' }]);
      expect((await choices({ q: 'old sale' })).total).toBe(0);
    });

    it('offers the pages a menu may be given to with `use=shown-on`', async () => {
      const refs = async (input: unknown) => (await choices(input)).items.map((page) => page.ref);
      // The account has one choice for all its pages; cart and search are pages, not links.
      expect(await refs({ use: 'shown-on', q: '/account' })).toEqual(['site-page:account']);
      expect(await refs({ use: 'shown-on', q: '/cart' })).toEqual(['site-page:cart']);
      expect(await refs({ use: 'shown-on', q: 'eid' })).toEqual([`landing-page:${DRAFT_PAGE}`]);
      expect(await refs({ q: '/cart' })).toEqual([]);
      expect(await refs({ use: 'shown-on', q: '/checkout' })).toEqual([]);
    });

    it('answers the named pages, an archived one too, and refuses a bad query', async () => {
      const named = await choices({
        ids: `info-page:help,landing-page:${ARCHIVED_PAGE},site-page:nowhere`,
      });
      expect(named.items.map((page) => [page.ref, page.live])).toEqual([
        ['info-page:help', true],
        [`landing-page:${ARCHIVED_PAGE}`, false],
      ]);
      for (const [input, path, problem] of [
        [{ ids: 'help' }, 'ids', 'format'],
        [{ ids: Array.from({ length: 101 }, (_, n) => `site-page:p${n}`).join() }, 'ids', 'count'],
        [{ ids: 'site-page:offers', q: 'x' }, 'ids', 'not-with-q'],
        [{ q: 'x'.repeat(121) }, 'q', 'length'],
        [{ q: ['a', 'b'] }, 'q', 'type'],
        [{ pageSize: '51' }, 'pageSize', 'range'],
        [{ page: '0' }, 'page', 'range'],
        [{ sort: 'x' }, 'sort', 'unknown-field'],
        [{ use: 'x' }, 'use', 'enum'],
      ] as const) {
        expect((await refusal(run(ListStorefrontLinkPages, editor, input))).fields).toEqual([
          { path, code: problem },
        ]);
      }
    });
  });
});
