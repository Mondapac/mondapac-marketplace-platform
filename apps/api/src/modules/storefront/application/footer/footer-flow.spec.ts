import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { RecordingOutbox } from '../../../../../test/support/catalog-tag-fakes';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AccessDeclaration } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import {
  STOREFRONT_FOOTER_EDIT,
  STOREFRONT_FOOTER_PUBLISH,
  STOREFRONT_FOOTER_READ,
} from '../../contracts/permissions';
import { STOREFRONT_AUDIT_ACTIONS } from '../../domain/audit';
import { DEFAULT_FOOTER, type FooterDocument } from '../../domain/footer';
import type { PageRepository } from '../ports/page.repository';
import type { FooterDependencies } from '../storefront-dependencies';
import { PublishStorefrontFooter } from '../use-cases/publish-footer.use-case';
import { RestoreStorefrontFooterVersion } from '../use-cases/restore-footer-version.use-case';
import { SaveStorefrontFooterDraft } from '../use-cases/save-footer-draft.use-case';
import { SyncStorefrontFooterTexts } from '../use-cases/sync-footer-texts.use-case';
import { ViewPublicStorefrontFooter } from '../use-cases/view-public-footer.use-case';
import { ViewStorefrontFooter } from '../use-cases/view-footer.use-case';
import type { FooterAdminView, PublicFooterView } from './footer-flow';
import { MemoryFooterStore } from './memory-footer-store';
import { fakePlanPages } from '../fake-plan-pages';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-19T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const READER = id<'Account'>(0x0e);
const EDITOR = id<'Account'>(0xed);
const ADMIN = id<'Account'>(0xad);
const MEAT = '01990000-0000-7000-8000-0000000000c1';
const ARCHIVED = '01990000-0000-7000-8000-0000000000c2';
const ACTIONS = new Set<string>(STOREFRONT_AUDIT_ACTIONS.map((a) => a.action));
const KEYS: Record<string, readonly string[]> = {
  [READER]: [STOREFRONT_FOOTER_READ.key],
  [EDITOR]: [STOREFRONT_FOOTER_READ.key, STOREFRONT_FOOTER_EDIT.key],
  [ADMIN]: [STOREFRONT_FOOTER_READ.key, STOREFRONT_FOOTER_EDIT.key, STOREFRONT_FOOTER_PUBLISH.key],
};

/** The pages the footer asks about: which information pages have a published version. */
class InfoPages implements Pick<PageRepository, 'publishedSystemKeys'> {
  readonly published: string[] = [];
  calls = 0;
  publish(key: string): void {
    this.published.push(key);
  }
  publishedSystemKeys(_m: MarketContext, keys: readonly string[]) {
    this.calls += 1;
    return Promise.resolve(this.published.filter((key) => keys.includes(key)));
  }
}

const clone = (document: FooterDocument): Record<string, unknown> =>
  JSON.parse(JSON.stringify(document)) as Record<string, unknown>;

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('storefront footer in market %s (other market %s)', (code, otherCode) => {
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
      `footer-${accountId.slice(-4)}-abcd`,
    );
  const reader = actorIn(market, READER);
  const editor = actorIn(market, EDITOR);
  const admin = actorIn(market, ADMIN);
  const buyer = testCallContext(market, 'anonymous');
  const system = testCallContext(market, 'system');

  let store: MemoryFooterStore;
  let pages: InfoPages;
  let audit: AuditEntry[];
  let outbox: RecordingOutbox;
  let synced: { prefix: string; texts: readonly { key: string; english: string }[] }[];
  let translations: Record<string, Record<string, string>>;
  let categories: { id: string; parentId: string | null; slug: string }[] | null;
  let blockedTerms: readonly string[];
  let marketDefaults: Record<string, FooterDocument>;
  let deps: FooterDependencies;

  beforeEach(() => {
    store = new MemoryFooterStore();
    pages = new InfoPages();
    audit = [];
    outbox = new RecordingOutbox();
    synced = [];
    translations = {};
    categories = [{ id: MEAT, parentId: null, slug: 'meat' }];
    blockedTerms = [];
    marketDefaults = {};
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      footers: store,
      footerDefaults: {
        forMarket: (target: MarketContext) => marketDefaults[target.marketId] ?? DEFAULT_FOOTER,
      },
      pages: pages as unknown as PageRepository,
      links: {
        categories: () => Promise.resolve(categories),
        sellerSlugs: () => Promise.resolve(new Map()),
      },
      blockedWords: { termsFor: () => blockedTerms },
      outbox,
      pageTranslations: {
        reviewedKeys: () => Promise.resolve(null),
        sync: (_context, prefix, texts) => {
          synced.push({ prefix, texts });
          return Promise.resolve({ ok: true });
        },
        texts: (_context, language) => Promise.resolve(translations[language] ?? null),
        textsOf: (_context, language) => Promise.resolve(translations[language] ?? null),
      },
      audit: {
        record: (_c: CallContext, entry: AuditEntry) => {
          if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown ${entry.action}`);
          audit.push(entry);
          return Promise.resolve();
        },
      },
      clock: new FixedClock(T0),
    };
  });

  type Answer = { ok: true; value: unknown } | { ok: false; error: { code: string } };
  type Runnable = new (
    g: typeof gate,
    d: FooterDependencies,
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
    return result.error as { code: string; fields?: { path: string; code: string }[] };
  };
  const view = (context = admin) => value<FooterAdminView>(run(ViewStorefrontFooter, context));
  const save = (document: unknown, expectedVersion: number, context = editor) =>
    run(SaveStorefrontFooterDraft, context, { expectedVersion, document });
  const publish = (expectedVersion: number, context = admin) =>
    run(PublishStorefrontFooter, context, { expectedVersion });
  const publicFooter = (language?: string) =>
    value<PublicFooterView>(run(ViewPublicStorefrontFooter, buyer, { language }));

  it('answers the built-in footer before anything is saved; buyers see it too', async () => {
    const current = await view(reader);
    expect(current.version).toBe(0);
    expect(current.hasDraftChanges).toBe(false);
    expect(current.published).toBeNull();
    expect(current.draft.document).toEqual(DEFAULT_FOOTER);
    expect(current.defaults).toEqual(DEFAULT_FOOTER);
    expect(current.versions).toEqual([]);
    // Not live today: the coming-soon site pages and every unpublished information page.
    expect(current.linkStatus['browse']).toBe('page-not-live');
    expect(current.linkStatus['express']).toBe('page-not-live');
    expect(current.linkStatus['help-centre']).toBe('page-not-live');
    expect(current.linkStatus['offers']).toBe('live');
    const forBuyer = await publicFooter();
    expect(forBuyer.version).toBe(0);
    expect(forBuyer.trustBar.items.map((item) => item.id)).toEqual([
      'certificates',
      'delivery',
      'prices',
      'secure',
    ]);
    const shop = forBuyer.columns.find((column) => column.id === 'shop')!;
    expect(shop.links.map((entry) => entry.href)).toEqual([
      '/offers',
      '/sellers',
      '/brands',
      '/account/lists',
    ]);
    // Every link of About goes to an unpublished information page: the column is left out.
    expect(forBuyer.columns.map((column) => column.id)).toEqual(['shop', 'help', 'sell']);
  });

  it('shows a link to an information page once that page is published', async () => {
    pages.publish('about');
    const forBuyer = await publicFooter();
    const about = forBuyer.columns.find((column) => column.id === 'about')!;
    expect(about.links).toEqual([
      { id: 'about-us', label: 'About Mondapac', href: '/about', external: false },
    ]);
    expect((await view()).choices.infoPages.find((page) => page.key === 'about')?.live).toBe(true);
  });

  it('shows a link to a plan page only while a program on it is live', async () => {
    const plan = fakePlanPages();
    deps = plan.into(deps);
    const next = clone(DEFAULT_FOOTER) as { columns: { links: unknown[] }[] };
    next.columns[0]!.links = [
      { id: 'club', label: 'Club', target: { kind: 'info-page', key: 'club' }, shown: true },
      { id: 'typed', label: 'Club too', target: { kind: 'path', path: '/club' }, shown: true },
      { id: 'offers', label: 'Offers', target: { kind: 'site-page', key: 'offers' }, shown: true },
    ];
    await value(save(next, 0));
    await value(publish(1));
    const shown = async () => (await publicFooter()).columns[0]!.links.map((entry) => entry.href);
    expect(await shown()).toEqual(['/offers']);
    expect((await view()).linkStatus).toMatchObject({
      club: 'page-not-live',
      typed: 'page-not-live',
    });
    plan.state.live = true;
    expect(await shown()).toEqual(['/club', '/club', '/offers']);
    const choices = (await view()).choices.infoPages;
    expect(choices.find((page) => page.key === 'club')).toEqual({
      key: 'club',
      path: '/club',
      live: true,
    });
    expect(choices.find((page) => page.key === 'sell-plans')?.live).toBe(false);
  });

  it('saves a draft that buyers do not see until it is published, then publishes it', async () => {
    const next = clone(DEFAULT_FOOTER);
    (next['about'] as { text: string }).text = 'Local food, checked.';
    const saved = await value<FooterAdminView>(save(next, 0));
    expect(saved.version).toBe(1);
    expect(saved.hasDraftChanges).toBe(true);
    expect(saved.published).toBeNull();
    expect((await publicFooter()).about.text).toBe(DEFAULT_FOOTER.about.text);
    expect(audit.map((entry) => [entry.action, entry.after])).toEqual([
      ['storefront.footer.draft-saved', { version: 1, changed: ['about'] }],
    ]);

    const published = await value<FooterAdminView>(publish(1));
    expect(published.version).toBe(2);
    expect(published.hasDraftChanges).toBe(false);
    expect(published.published?.version).toBe(2);
    expect(published.versions).toEqual([
      { version: 2, publishedAt: T0, publishedBy: ADMIN, restoredFrom: null, changed: ['about'] },
    ]);
    const forBuyer = await publicFooter();
    expect(forBuyer.version).toBe(2);
    expect(forBuyer.about.text).toBe('Local food, checked.');
    expect(audit.at(-1)).toMatchObject({
      action: 'storefront.footer.published',
      before: { version: 0 },
      after: { version: 2, changed: ['about'] },
    });
    expect(outbox.types).toEqual(['storefront.footer-published.v1']);
    // The audit and the event carry ids and section names only, never a text.
    expect(JSON.stringify([audit, outbox.appended])).not.toContain('Local food');
  });

  it('saves the built-in footer as a first draft, and saving the same again changes nothing', async () => {
    const first = await value<FooterAdminView>(save(clone(DEFAULT_FOOTER), 0));
    expect(first.version).toBe(1);
    const again = await value<FooterAdminView>(save(clone(DEFAULT_FOOTER), 1));
    expect(again.version).toBe(1);
    expect(audit).toHaveLength(1);
  });

  it('refuses a stale expectedVersion so two admins never overwrite each other', async () => {
    await value(save(clone(DEFAULT_FOOTER), 0));
    const next = clone(DEFAULT_FOOTER);
    (next['bottomBar'] as { backToTop: boolean }).backToTop = false;
    expect(await refusal(save(next, 0))).toEqual({ code: 'storefront.conflict' });
    expect(await refusal(publish(0))).toEqual({ code: 'storefront.conflict' });
  });

  it('refuses a publish with nothing new to publish', async () => {
    expect(await refusal(publish(0))).toEqual({ code: 'storefront.nothing-to-publish' });
    await value(save(clone(DEFAULT_FOOTER), 0));
    await value(publish(1));
    expect(await refusal(publish(2))).toEqual({ code: 'storefront.nothing-to-publish' });
  });

  it('copies an earlier published version into the draft', async () => {
    await value(save(clone(DEFAULT_FOOTER), 0));
    await value(publish(1));
    const next = clone(DEFAULT_FOOTER);
    (next['trustBar'] as { shown: boolean }).shown = false;
    await value(save(next, 2));
    await value(publish(3));
    const restored = await value<FooterAdminView>(
      run(RestoreStorefrontFooterVersion, admin, { expectedVersion: 4, version: 2 }),
    );
    expect(restored.version).toBe(5);
    expect(restored.hasDraftChanges).toBe(true);
    expect(restored.draft.document).toEqual(DEFAULT_FOOTER);
    expect(audit.at(-1)).toMatchObject({
      action: 'storefront.footer.restored',
      after: { version: 5, from: 2 },
    });
    const republished = await value<FooterAdminView>(publish(5));
    expect(republished.versions.map((entry) => [entry.version, entry.restoredFrom])).toEqual([
      [6, 2],
      [4, null],
      [2, null],
    ]);
    expect(republished.versions[0]!.changed).toEqual(['trust-bar']);
    // A draft version is no published version: nothing to restore.
    expect(
      await refusal(run(RestoreStorefrontFooterVersion, admin, { expectedVersion: 6, version: 5 })),
    ).toEqual({ code: 'storefront.version-not-found' });
  });

  it('checks every permission: read, edit (draft), publish (publish and restore)', async () => {
    expect(await refusal(run(ViewStorefrontFooter, buyer))).toMatchObject({
      code: 'access.unauthenticated',
    });
    expect(await refusal(save(clone(DEFAULT_FOOTER), 0, reader))).toEqual({
      code: 'access.denied',
    });
    await value(save(clone(DEFAULT_FOOTER), 0, editor));
    expect(await refusal(publish(1, editor))).toEqual({ code: 'access.denied' });
    expect(
      await refusal(
        run(RestoreStorefrontFooterVersion, editor, { expectedVersion: 1, version: 1 }),
      ),
    ).toEqual({ code: 'access.denied' });
    expect(await refusal(run(SyncStorefrontFooterTexts, admin))).toMatchObject({
      code: 'access.denied',
    });
    expect(store.versions.get(market.marketId)).toHaveLength(1);
  });

  it.each([
    [
      'an external link that is not https',
      ['external', { kind: 'external', url: 'http://x.example' }],
    ],
    ['a javascript: link', ['external', { kind: 'external', url: 'javascript:alert(1)' }]],
    ['a link with a user name', ['external', { kind: 'external', url: 'https://a@x.example/' }]],
    ['a link with a port', ['external', { kind: 'external', url: 'https://x.example:8443/' }]],
    ['a path that is not a site path', ['path', { kind: 'path', path: '//evil.example' }]],
    ['a path that climbs', ['path', { kind: 'path', path: '/a/../admin' }]],
    ['a path with // inside', ['path', { kind: 'path', path: '/help//evil.example' }]],
    [
      'an external link the URL parser would rewrite',
      ['external', { kind: 'external', url: 'https://X.example/a/./b' }],
    ],
    ['an external link with no path', ['external', { kind: 'external', url: 'https://x.example' }]],
    ['an unknown site page', ['site-page', { kind: 'site-page', key: 'admin' }]],
    ['an unknown information page', ['info-page', { kind: 'info-page', key: 'checkout' }]],
    ['a category that is no id', ['category', { kind: 'category', id: 'meat' }]],
  ] as const)('refuses %s', async (_name, [, target]) => {
    const next = clone(DEFAULT_FOOTER);
    const shop = (next['columns'] as { links: { target: unknown }[] }[])[0]!;
    shop.links[0]!.target = target;
    const error = await refusal(save(next, 0));
    expect(error.code).toBe('validation.failed');
    expect(error.fields?.[0]?.path).toMatch(/^document\.columns\[0\]\.links\[0\]\.target\./u);
    expect(store.versions.size).toBe(0);
  });

  it('refuses markup, long texts, duplicate ids, unknown fields and wrong counts', async () => {
    const next = clone(DEFAULT_FOOTER) as {
      trustBar: { items: { title: string; text: string; id: string }[] };
      about: { text: string };
      columns: { id: string; links: unknown[] }[];
      bottomBar: { paymentMarks: string[] };
      extra?: boolean;
    };
    next.trustBar.items[0]!.title = '<b>Checked</b>';
    next.trustBar.items[1]!.text = 'x'.repeat(101);
    next.trustBar.items[2]!.id = next.trustBar.items[3]!.id;
    next.about.text = 'x'.repeat(201);
    next.bottomBar.paymentMarks = ['visa', 'bitcoin'];
    next.extra = true;
    const error = await refusal(save(next, 0));
    expect(error.fields).toEqual(
      expect.arrayContaining([
        { path: 'document.extra', code: 'unknown-field' },
        { path: 'document.trustBar.items[0].title', code: 'markup' },
        { path: 'document.trustBar.items[1].text', code: 'length' },
        { path: 'document.trustBar.items[3].id', code: 'duplicate' },
        { path: 'document.about.text', code: 'length' },
        { path: 'document.bottomBar.paymentMarks', code: 'enum' },
      ]),
    );
    const one = clone(DEFAULT_FOOTER) as { columns: unknown[] };
    one.columns = one.columns.slice(0, 1);
    expect((await refusal(save(one, 0))).fields).toEqual([
      { path: 'document.columns', code: 'count' },
    ]);
    const crowded = clone(DEFAULT_FOOTER) as { columns: { links: unknown[] }[] };
    crowded.columns[0]!.links = Array.from({ length: 9 }, (_, n) => ({
      id: `l${n}`,
      label: 'Offers',
      target: { kind: 'site-page', key: 'offers' },
      shown: true,
    }));
    expect((await refusal(save(crowded, 0))).fields).toEqual([
      { path: 'document.columns[0].links', code: 'count' },
    ]);
    const sameLink = clone(DEFAULT_FOOTER) as { columns: { links: { id: string }[] }[] };
    sameLink.columns[1]!.links[0]!.id = 'offers';
    expect((await refusal(save(sameLink, 0))).fields).toEqual([
      { path: 'document.columns[1].links[0].id', code: 'duplicate' },
    ]);
    expect(
      (await refusal(run(SaveStorefrontFooterDraft, editor, { document: DEFAULT_FOOTER }))).fields,
    ).toEqual([{ path: 'expectedVersion', code: 'required' }]);
  });

  it('keeps an external link as https and marks it external for the buyer app', async () => {
    const next = clone(DEFAULT_FOOTER);
    const shop = (next['columns'] as { links: unknown[] }[])[0]!;
    shop.links.push({
      id: 'recipes-blog',
      label: 'Recipes blog',
      target: { kind: 'external', url: 'https://blog.example.com/recipes' },
      shown: true,
    });
    await value(save(next, 0));
    await value(publish(1));
    const link = (await publicFooter()).columns[0]!.links.at(-1);
    expect(link).toEqual({
      id: 'recipes-blog',
      label: 'Recipes blog',
      href: 'https://blog.example.com/recipes',
      external: true,
    });
  });

  it('links a category of every level of the tree to its own page', async () => {
    const levels = [1, 2, 3, 4].map((n) => ({
      id: `01990000-0000-7000-8000-00000000010${n}`,
      parentId: n === 1 ? null : `01990000-0000-7000-8000-00000000010${n - 1}`,
      slug: `level-${n}`,
    }));
    categories = levels;
    const next = clone(DEFAULT_FOOTER) as { columns: { links: unknown[] }[] };
    next.columns[0]!.links = levels.map(({ id, slug }) => ({
      id: slug,
      label: slug,
      target: { kind: 'category', id },
      shown: true,
    }));
    await value(save(next, 0));
    await value(publish(1));
    expect((await publicFooter()).columns[0]!.links.map((link) => link.href)).toEqual([
      '/c/level-1',
      '/c/level-2',
      '/c/level-3',
      '/c/level-4',
    ]);
  });

  it('hides hidden items and links, archived categories, and category links when catalog fails', async () => {
    const next = clone(DEFAULT_FOOTER) as {
      trustBar: { items: { shown: boolean }[] };
      columns: { links: { id: string; label: string; target: unknown; shown: boolean }[] }[];
    };
    next.trustBar.items[0]!.shown = false;
    next.columns[0]!.links[0]!.shown = false;
    next.columns[0]!.links.pop(); // at most 8 links a column
    next.columns[0]!.links.push(
      { id: 'meat', label: 'Meat', target: { kind: 'category', id: MEAT }, shown: true },
      { id: 'old', label: 'Old', target: { kind: 'category', id: ARCHIVED }, shown: true },
      { id: 'soon', label: 'Soon', target: { kind: 'path', path: '/browse?x=1' }, shown: true },
    );
    await value(save(next, 0));
    const draft = await view();
    expect(draft.linkStatus['meat']).toBe('live');
    expect(draft.linkStatus['old']).toBe('category-archived');
    expect(draft.linkStatus['soon']).toBe('page-not-live');
    await value(publish(1));
    let forBuyer = await publicFooter();
    expect(forBuyer.trustBar.items.map((item) => item.id)).toEqual([
      'delivery',
      'prices',
      'secure',
    ]);
    expect(forBuyer.columns[0]!.links.map((entry) => entry.id)).toEqual([
      'sellers',
      'brands',
      'saved-lists',
      'meat',
    ]);
    expect(forBuyer.columns[0]!.links.at(-1)?.href).toBe('/c/meat');
    categories = null;
    forBuyer = await publicFooter();
    expect(forBuyer.columns[0]!.links.map((entry) => entry.id)).not.toContain('meat');
    expect((await view()).linkStatus['meat']).toBe('unknown');
  });

  it('answers no trust items when the trust bar is switched off', async () => {
    const next = clone(DEFAULT_FOOTER);
    (next['trustBar'] as { shown: boolean }).shown = false;
    await value(save(next, 0));
    await value(publish(1));
    expect((await publicFooter()).trustBar).toEqual({ shown: false, items: [] });
  });

  it('warns about blocked words by path only, and still saves', async () => {
    blockedTerms = ['butchers'];
    const saved = await value<FooterAdminView>(save(clone(DEFAULT_FOOTER), 0));
    expect(saved.blockedFields).toEqual(['about.text']);
  });

  it('translates the default footer that buyers see before the first publish', async () => {
    expect(await value(run(SyncStorefrontFooterTexts, system))).toMatchObject({
      code: 'storefront.footer-texts-synced',
    });
    expect(synced[0]).toMatchObject({ prefix: 'page.footer.' });
    expect(synced[0]!.texts.map((entry) => entry.key)).toContain('page.footer.about');
    translations = { fa: { 'page.footer.about': 'فروشندگان محلی' } };
    expect(await publicFooter('fa')).toMatchObject({
      version: 0,
      language: 'fa',
      about: { text: 'فروشندگان محلی' },
    });
  });

  it('follows a footer that is published while the older one is synced', async () => {
    const next = clone(DEFAULT_FOOTER) as { about: { text: string } };
    next.about.text = 'Newer words';
    await value(save(next, 0));
    const { pageTranslations } = deps;
    let first = true;
    deps = {
      ...deps,
      pageTranslations: {
        ...pageTranslations,
        sync: async (...args) => {
          if (first) {
            first = false;
            await value(publish(1));
          }
          return pageTranslations.sync(...args);
        },
      },
    };
    await value(run(SyncStorefrontFooterTexts, system));
    expect(synced).toHaveLength(2);
    expect(synced[1]!.texts.find(({ key }) => key === 'page.footer.about')?.english).toBe(
      'Newer words',
    );
  });

  it('syncs the published texts for translation and serves reviewed ones', async () => {
    const next = clone(DEFAULT_FOOTER) as {
      trustBar: { items: { shown: boolean; title: string }[] };
      columns: { links: { shown: boolean }[] }[];
    };
    next.trustBar.items[3]!.shown = false;
    next.trustBar.items[0]!.title = "Sellers' {certificates}";
    next.columns[0]!.links[5]!.shown = false;
    await value(save(next, 0));
    await value(publish(1));
    const outcome = await value<{ code: string; texts: number }>(
      run(SyncStorefrontFooterTexts, system),
    );
    expect(outcome.code).toBe('storefront.footer-texts-synced');
    expect(synced).toHaveLength(1);
    const { prefix, texts } = synced[0]!;
    expect(prefix).toBe('page.footer.');
    const keys = texts.map((entry) => entry.key);
    expect(keys).toContain('page.footer.trust.certificates.title');
    expect(keys).toContain('page.footer.about');
    expect(keys).toContain('page.footer.columns.shop.title');
    expect(keys).toContain('page.footer.links.offers.label');
    // Hidden items and links are not sent for translation.
    expect(keys).not.toContain('page.footer.trust.secure.title');
    expect(keys).not.toContain('page.footer.links.express.label');
    // The English is an ICU literal, so any admin text is a valid message.
    expect(
      texts.find((entry) => entry.key === 'page.footer.trust.certificates.title')?.english,
    ).toBe("Sellers'' '{'certificates'}'");
    translations = {
      fa: {
        'page.footer.about': 'فروشندگان محلی',
        'page.footer.columns.shop.title': '<b>خرید</b>',
      },
    };
    const inFarsi = await publicFooter('fa');
    expect(inFarsi.language).toBe('fa');
    expect(inFarsi.about.text).toBe('فروشندگان محلی');
    // A message with a tag cannot be read as plain text: the English stays.
    expect(inFarsi.columns[0]!.title).toBe('Shop');
    // A quoted tag, a hidden character or a text far too long reads as plain text but is no
    // safe footer text: the English stays.
    translations = {
      fa: {
        'page.footer.about': "'<img src=x onerror=alert(1)>'",
        'page.footer.columns.shop.title': 'خر\u200eید',
        'page.footer.links.offers.label': 'ا'.repeat(81),
        'page.footer.columns.help.title': 'راهنما',
      },
    };
    const guarded = await publicFooter('fa');
    expect(guarded.about.text).toBe(DEFAULT_FOOTER.about.text);
    expect(guarded.columns[0]!.title).toBe('Shop');
    expect(guarded.columns[0]!.links[0]!.label).toBe('Offers');
    expect(guarded.columns[1]!.title).toBe('راهنما');
    expect((await publicFooter('xx')).language).toBeNull();
  });

  it('keeps each Market apart', async () => {
    await value(save(clone(DEFAULT_FOOTER), 0));
    await value(publish(1));
    const elsewhere = await value<FooterAdminView>(
      run(ViewStorefrontFooter, actorIn(other, ADMIN)),
    );
    expect(elsewhere.version).toBe(0);
    expect(elsewhere.published).toBeNull();
    expect(store.versions.get(other.marketId)).toBeUndefined();
  });

  it('never serves a damaged stored row: buyers keep the built-in footer', async () => {
    store.versions.set(market.marketId, [
      {
        version: 1,
        kind: 'published',
        document: null,
        restoredFrom: null,
        changedAt: T0,
        changedBy: ADMIN,
      },
    ]);
    const forBuyer = await publicFooter();
    expect(forBuyer.version).toBe(0);
    expect(forBuyer.about.text).toBe(DEFAULT_FOOTER.about.text);
  });

  it('serves the previous good version when the newest published row is damaged', async () => {
    const first = clone(DEFAULT_FOOTER) as { about: { text: string } };
    first.about.text = 'First published text';
    await value(save(first, 0));
    await value(publish(1));
    const rows = store.versions.get(market.marketId)!;
    rows.push({
      version: 3,
      kind: 'published',
      document: null,
      restoredFrom: null,
      changedAt: T0,
      changedBy: ADMIN,
    });
    const forBuyer = await publicFooter();
    expect(forBuyer.version).toBe(2);
    expect(forBuyer.about.text).toBe('First published text');
    await value(run(SyncStorefrontFooterTexts, system));
    expect(synced.at(-1)!.texts.find((entry) => entry.key === 'page.footer.about')?.english).toBe(
      'First published text',
    );
  });

  it('asks no information pages when the footer links to none', async () => {
    const next = clone(DEFAULT_FOOTER) as {
      columns: { links: { target: { kind: string } }[] }[];
    };
    for (const column of next.columns) {
      column.links = column.links.filter(
        (entry) => entry.target.kind !== 'info-page' && entry.target.kind !== 'path',
      );
    }
    next.columns = next.columns.filter((column) => column.links.length > 0);
    await value(save(next, 0));
    await value(publish(1));
    pages.calls = 0;
    await publicFooter();
    expect(pages.calls).toBe(0);
  });

  it("starts each Market from its own default footer, and never from another Market's", async () => {
    const own = clone(DEFAULT_FOOTER) as { about: { text: string } };
    own.about.text = `Local food in ${code}.`;
    marketDefaults[market.marketId] = own as unknown as FooterDocument;
    const first = await view();
    expect(first.draft.document.about.text).toBe(`Local food in ${code}.`);
    expect(first.defaults.about.text).toBe(`Local food in ${code}.`);
    expect((await publicFooter()).about.text).toBe(`Local food in ${code}.`);
    const elsewhere = await value<FooterAdminView>(
      run(ViewStorefrontFooter, actorIn(other, ADMIN)),
    );
    expect(elsewhere.defaults).toEqual(DEFAULT_FOOTER);
    // Saving the Market's default unchanged is a first draft that changed nothing.
    const saved = await value<FooterAdminView>(save(own, 0));
    expect(saved.version).toBe(1);
  });
});
