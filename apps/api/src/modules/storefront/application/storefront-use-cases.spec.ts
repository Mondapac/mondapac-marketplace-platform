import { slideRef } from './campaign-display';
import { MemoryCampaignDisplay } from './memory-campaign-display';
import type { PageLayoutDependencies } from './page-layout-flow';
import type { SliderDependencies } from './storefront-dependencies';
import { RecordingOutbox } from '../../../../test/support/catalog-tag-fakes';
import { SyncInfoPageTexts } from './use-cases/sync-info-page-texts.use-case';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { MemorySlides } from '../../../../test/support/memory-slide-repository';
import { MemoryTargets } from '../../../../test/support/memory-slide-targets';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { AccessDeclaration } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  STOREFRONT_NAVIGATION_APPROVE,
  STOREFRONT_NAVIGATION_EDIT,
  STOREFRONT_PAGE_ARCHIVE,
  STOREFRONT_PAGE_CREATE,
  STOREFRONT_PAGE_EDIT,
  STOREFRONT_PAGE_PUBLISH,
  STOREFRONT_PAGE_READ,
  STOREFRONT_SHOWCASE_EDIT,
  STOREFRONT_SHOWCASE_PUBLISH,
  STOREFRONT_SHOWCASE_READ,
  STOREFRONT_PAGE_LAYOUT_MANAGE,
} from '../contracts/permissions';
import type { LegalPageVersion } from '../../legal';
import { STOREFRONT_AUDIT_ACTIONS } from '../domain/audit';
import { defaultConfig, storedConfig, type SourceKind } from '../domain/showcases';
import { live } from './public-flow';
import type { PageDetailView } from './page-flow';
import type { PageRecord, PageRepository, Stamp, VersionRecord } from './ports/page.repository';
import { AddStorefrontModule } from './use-cases/add-module.use-case';
import { ArchiveStorefrontPage } from './use-cases/archive-page.use-case';
import { DeleteStorefrontPage } from './use-cases/delete-page.use-case';
import { CreateStorefrontPage } from './use-cases/create-page.use-case';
import { DeleteStorefrontPageLayout } from './use-cases/delete-page-layout.use-case';
import { ListStorefrontPageLayouts } from './use-cases/list-page-layouts.use-case';
import { SaveStorefrontPageLayout } from './use-cases/save-page-layout.use-case';
import type { PageLayoutRepository, SavedPageLayout } from './ports/page-layout.repository';
import { ListStorefrontPages } from './use-cases/list-pages.use-case';
import { PublishStorefrontPage } from './use-cases/publish-page.use-case';
import { PublishStorefrontPageWithShowcases } from './use-cases/publish-page-with-showcases.use-case';
import { CancelStorefrontPageSchedule } from './use-cases/cancel-page-schedule.use-case';
import { RunStorefrontPageSchedules } from './use-cases/run-page-schedules.use-case';
import { ScheduleStorefrontPage } from './use-cases/schedule-page.use-case';
import { ScheduleStorefrontPageWithShowcases } from './use-cases/schedule-page-with-showcases.use-case';
import { MemorySliderStore } from './slider/memory-slider-store';
import { EMPTY_SLIDER, type SliderSlide } from '../domain/sliders';
import type { PublicSlider } from '../domain/slider-public';
import { archiveSlider } from './slider/slider-flow';
import { InMemoryPageSchedules } from './testing/in-memory-page-schedules';
import { CreateStorefrontShowcase } from './use-cases/create-showcase.use-case';
import { UpdateStorefrontShowcaseDraft } from './use-cases/update-showcase-draft.use-case';
import type { ShowcaseDetailView } from './showcase-flow';
import { RemoveStorefrontModule } from './use-cases/remove-module.use-case';
import { ReorderStorefrontModules } from './use-cases/reorder-modules.use-case';
import { SetStorefrontPageLayout } from './use-cases/set-page-layout.use-case';
import { RestoreStorefrontPageVersion } from './use-cases/restore-page-version.use-case';
import { NameStorefrontPageVersion } from './use-cases/name-page-version.use-case';
import { DiscardStorefrontPageDraft } from './use-cases/discard-page-draft.use-case';
import { sliderProblems } from './slider/slider-placements';
import type { PageProgram, PlanProgramChoice } from '../domain/plan-modules';
import { ListStorefrontPlanPrograms } from './use-cases/list-plan-programs.use-case';
import { UpdateStorefrontModule } from './use-cases/update-module.use-case';
import { UpdateStorefrontPageSettings } from './use-cases/update-page-settings.use-case';
import { ViewStorefrontCatalogue } from './use-cases/view-catalogue.use-case';
import { ViewStorefrontPage } from './use-cases/view-page.use-case';
import { ViewLegalPageVersion } from './use-cases/view-legal-page-version.use-case';
import { ViewPublishedLandingPage } from './use-cases/view-published-landing-page.use-case';
import { ViewPublishedStorefrontPage } from './use-cases/view-published-page.use-case';
import { ViewServedPlacements } from './use-cases/view-served-placements.use-case';
import { MemorySlideImageStore } from './slide-images/memory-slide-image-store';
import { InMemoryShowcases } from './testing/in-memory-showcases';

// The storefront use cases in memory on both Market fixtures, behind a gate that grants each
// actor only its own keys: a content editor (read, edit, create) drafts pages; only the platform
// admin's protected keys publish and archive.
// Buyers with no session read only what was published or approved.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-17T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const EDITOR = id<'Account'>(0xed);
const ADMIN = id<'Account'>(0xad);
/** A second platform admin, for the two-person publish of a legal page. */
const ADMIN_TWO = id<'Account'>(0xae);
/** A platform admin who also holds the showcase keys (page editor 1.2: page and showcases at once). */
const PUBLISHER = id<'Account'>(0xaf);
const IMAGE = { ref: 'campaign-default', alt: 'Gifts' };
const ACTIONS = new Set<string>(STOREFRONT_AUDIT_ACTIONS.map((a) => a.action));
const EDITOR_KEYS = [
  STOREFRONT_PAGE_READ.key,
  STOREFRONT_PAGE_EDIT.key,
  STOREFRONT_PAGE_CREATE.key,
  STOREFRONT_NAVIGATION_EDIT.key,
];
const ADMIN_KEYS = [
  ...EDITOR_KEYS,
  STOREFRONT_PAGE_LAYOUT_MANAGE.key,
  STOREFRONT_PAGE_PUBLISH.key,
  STOREFRONT_PAGE_ARCHIVE.key,
  STOREFRONT_NAVIGATION_APPROVE.key,
];
const PUBLISHER_KEYS = [
  ...ADMIN_KEYS,
  STOREFRONT_SHOWCASE_READ.key,
  STOREFRONT_SHOWCASE_EDIT.key,
  STOREFRONT_SHOWCASE_PUBLISH.key,
];

class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown action ${entry.action}`);
    this.entries.push(entry);
    return Promise.resolve();
  }
}

/** Like the tables: unique system keys, slugs and old slugs; one draft and one published version. */
class MemoryPages implements PageRepository {
  readonly pages = new Map<string, PageRecord>();
  readonly versionRows = new Map<string, VersionRecord>();
  readonly redirects = new Map<string, Id<'StorefrontPage'>>();
  readonly locked: string[] = [];

  listPages() {
    return Promise.resolve([...this.pages.values()].reverse());
  }
  pagesByIds(_m: MarketContext, ids: readonly Id<'StorefrontPage'>[]) {
    return Promise.resolve([...this.pages.values()].filter((page) => ids.includes(page.id)));
  }
  summaries() {
    const pageIds = new Set([...this.versionRows.values()].map((v) => v.pageId));
    return Promise.resolve(
      [...pageIds].map((pageId) => {
        const of = [...this.versionRows.values()].filter((v) => v.pageId === pageId);
        const draft = of.find((v) => v.state === 'draft');
        const published = of.find((v) => v.state === 'published');
        return {
          pageId,
          draftVersionNo: draft?.versionNo ?? null,
          publishedVersionNo: published?.versionNo ?? null,
          publishedAt: published?.publishedAt ?? null,
        };
      }),
    );
  }
  findPage(_m: MarketContext, pageId: Id<'StorefrontPage'>) {
    return Promise.resolve(this.pages.get(pageId) ?? null);
  }
  findSystemPage(_m: MarketContext, key: string) {
    return Promise.resolve([...this.pages.values()].find((p) => p.systemKey === key) ?? null);
  }
  publishedSystemKeys(_m: MarketContext, keys: readonly string[]) {
    const published = new Set(
      [...this.versionRows.values()].filter((v) => v.state === 'published').map((v) => v.pageId),
    );
    return Promise.resolve(
      [...this.pages.values()].flatMap((p) =>
        p.kind === 'system' &&
        p.systemKey !== null &&
        keys.includes(p.systemKey) &&
        published.has(p.id)
          ? [p.systemKey]
          : [],
      ),
    );
  }
  liveLandingSlugs(_m: MarketContext, ids: readonly string[], now: Temporal.Instant) {
    return Promise.resolve(
      new Map(
        [...this.pages.values()].flatMap((p): [string, string][] =>
          ids.includes(p.id) &&
          p.slug !== null &&
          live(p, now) &&
          [...this.versionRows.values()].some((v) => v.pageId === p.id && v.state === 'published')
            ? [[p.id, p.slug]]
            : [],
        ),
      ),
    );
  }
  findBySlug(_m: MarketContext, slug: string) {
    return Promise.resolve([...this.pages.values()].find((p) => p.slug === slug) ?? null);
  }
  lockPage(m: MarketContext, pageId: Id<'StorefrontPage'>) {
    this.locked.push(pageId);
    return this.findPage(m, pageId);
  }
  insertPage(_m: MarketContext, page: PageRecord) {
    if (page.slug !== null && [...this.pages.values()].some((p) => p.slug === page.slug)) {
      throw new Error('unique slug');
    }
    if (
      page.systemKey !== null &&
      [...this.pages.values()].some((p) => p.systemKey === page.systemKey)
    ) {
      throw new Error('unique key');
    }
    this.pages.set(page.id, page);
    return Promise.resolve();
  }
  insertSystemPageIfAbsent(m: MarketContext, page: PageRecord) {
    if ([...this.pages.values()].some((p) => p.systemKey === page.systemKey)) {
      return Promise.resolve(false);
    }
    return this.insertPage(m, page).then(() => true);
  }
  updatePage(
    _m: MarketContext,
    pageId: Id<'StorefrontPage'>,
    change: Parameters<PageRepository['updatePage']>[2],
    stamp: Stamp,
  ) {
    this.pages.set(pageId, { ...this.pages.get(pageId)!, ...change, updatedAt: stamp.at });
    return Promise.resolve();
  }
  everPublished(_m: MarketContext, pageId: Id<'StorefrontPage'>) {
    return Promise.resolve(
      [...this.versionRows.values()].some((v) => v.pageId === pageId && v.publishedAt !== null),
    );
  }
  deletePage(_m: MarketContext, pageId: Id<'StorefrontPage'>) {
    for (const [key, row] of this.versionRows) {
      if (row.pageId === pageId) this.versionRows.delete(key);
    }
    this.pages.delete(pageId);
    return Promise.resolve();
  }
  versions(_m: MarketContext, pageId: Id<'StorefrontPage'>) {
    return Promise.resolve(
      [...this.versionRows.values()]
        .filter((v) => v.pageId === pageId && v.state !== 'discarded')
        .sort((a, b) => b.versionNo - a.versionNo),
    );
  }
  findVersion(
    _m: MarketContext,
    pageId: Id<'StorefrontPage'>,
    versionId: Id<'StorefrontPageVersion'>,
  ) {
    const row = this.versionRows.get(versionId);
    return Promise.resolve(row !== undefined && row.pageId === pageId ? row : null);
  }
  findDraft(_m: MarketContext, pageId: Id<'StorefrontPage'>) {
    return Promise.resolve(
      [...this.versionRows.values()].find((v) => v.pageId === pageId && v.state === 'draft') ??
        null,
    );
  }
  findPublished(_m: MarketContext, pageId: Id<'StorefrontPage'>) {
    return Promise.resolve(
      [...this.versionRows.values()].find((v) => v.pageId === pageId && v.state === 'published') ??
        null,
    );
  }
  findPublishedAt(_m: MarketContext, pageId: Id<'StorefrontPage'>, at: Temporal.Instant) {
    const read = [...this.versionRows.values()]
      .filter(
        (v) =>
          v.pageId === pageId &&
          v.publishedAt !== null &&
          Temporal.Instant.compare(v.publishedAt, at) <= 0,
      )
      .sort((a, b) => b.versionNo - a.versionNo);
    return Promise.resolve(read[0] ?? null);
  }
  lastVersionNo(_m: MarketContext, pageId: Id<'StorefrontPage'>) {
    return Promise.resolve(
      Math.max(
        0,
        ...[...this.versionRows.values()]
          .filter((v) => v.pageId === pageId)
          .map((v) => v.versionNo),
      ),
    );
  }
  lastLayoutRevision(_m: MarketContext, pageId: Id<'StorefrontPage'>) {
    return Promise.resolve(
      Math.max(
        0,
        ...[...this.versionRows.values()]
          .filter((v) => v.pageId === pageId)
          .map((v) => v.layoutRevision),
      ),
    );
  }
  async insertDraft(
    m: MarketContext,
    draft: Parameters<PageRepository['insertDraft']>[1],
    stamp: Stamp,
  ) {
    if ((await this.findDraft(m, draft.pageId)) !== null) throw new Error('two drafts');
    this.versionRows.set(draft.id, {
      ...draft,
      layout: draft.layout ?? null,
      layoutRevision: draft.layoutRevision ?? 1,
      state: 'draft',
      settings: null,
      createdAt: stamp.at,
      createdBy: stamp.by,
      updatedAt: stamp.at,
      updatedBy: stamp.by,
      editedBy: [stamp.by],
      publishedAt: null,
      publishedBy: null,
      name: null,
    });
  }
  updateDraft(
    _m: MarketContext,
    versionId: Id<'StorefrontPageVersion'>,
    placements: Record<string, unknown>,
    stamp: Stamp,
    editor = true,
    layout?: { readonly layout: Record<string, unknown> | null; readonly revision: number },
  ) {
    const row = this.versionRows.get(versionId)!;
    if (row.state === 'draft') {
      this.versionRows.set(versionId, {
        ...row,
        // As a jsonb column gives it back: plain JSON.
        placements: JSON.parse(JSON.stringify(placements)) as Record<string, unknown>,
        ...(layout === undefined
          ? {}
          : { layout: structuredClone(layout.layout), layoutRevision: layout.revision }),
        updatedAt: stamp.at,
        updatedBy: stamp.by,
        editedBy:
          editor && !row.editedBy.includes(stamp.by) ? [...row.editedBy, stamp.by] : row.editedBy,
      });
    }
    return Promise.resolve();
  }
  updateDraftSettings(
    _m: MarketContext,
    versionId: Id<'StorefrontPageVersion'>,
    settings: Record<string, unknown> | null,
    stamp: Stamp,
    editor = true,
  ) {
    const row = this.versionRows.get(versionId)!;
    if (row.state === 'draft') {
      this.versionRows.set(versionId, {
        ...row,
        settings: settings === null ? null : structuredClone(settings),
        updatedAt: stamp.at,
        updatedBy: stamp.by,
        editedBy:
          !editor || row.editedBy.includes(stamp.by) ? row.editedBy : [...row.editedBy, stamp.by],
      });
    }
    return Promise.resolve();
  }
  discardDraft(_m: MarketContext, id: Id<'StorefrontPageVersion'>, stamp: Stamp) {
    const row = this.versionRows.get(id);
    if (row?.state === 'draft') {
      this.versionRows.set(id, { ...row, state: 'discarded', updatedAt: stamp.at });
    }
    return Promise.resolve();
  }
  setVersionName(_m: MarketContext, id: Id<'StorefrontPageVersion'>, name: string | null) {
    const row = this.versionRows.get(id);
    if (row !== undefined) this.versionRows.set(id, { ...row, name });
    return Promise.resolve();
  }
  publishDraft(
    _m: MarketContext,
    pageId: Id<'StorefrontPage'>,
    draftId: Id<'StorefrontPageVersion'>,
    stamp: Stamp,
  ) {
    for (const [key, row] of this.versionRows) {
      if (row.pageId === pageId && row.state === 'published') {
        this.versionRows.set(key, { ...row, state: 'retired' });
      }
    }
    const draft = this.versionRows.get(draftId)!;
    this.versionRows.set(draftId, {
      ...draft,
      state: 'published',
      publishedAt: stamp.at,
      publishedBy: stamp.by,
    });
    return Promise.resolve();
  }
  publishCopy(
    _m: MarketContext,
    pageId: Id<'StorefrontPage'>,
    version: Parameters<PageRepository['publishCopy']>[2],
    stamp: Stamp,
  ) {
    for (const [key, row] of this.versionRows) {
      if (row.pageId === pageId && row.state === 'published') {
        this.versionRows.set(key, { ...row, state: 'retired' });
      }
    }
    this.versionRows.set(version.id, {
      ...structuredClone(version),
      pageId,
      state: 'published',
      createdAt: stamp.at,
      createdBy: stamp.by,
      updatedAt: stamp.at,
      updatedBy: stamp.by,
      editedBy: [stamp.by],
      publishedAt: stamp.at,
      publishedBy: stamp.by,
      name: null,
    });
    return Promise.resolve();
  }
  findRedirect(_m: MarketContext, slug: string) {
    return Promise.resolve(this.redirects.get(slug) ?? null);
  }
  insertRedirect(_m: MarketContext, redirect: Parameters<PageRepository['insertRedirect']>[1]) {
    if (this.redirects.has(redirect.fromSlug)) throw new Error('unique redirect');
    this.redirects.set(redirect.fromSlug, redirect.pageId);
    return Promise.resolve();
  }
  deleteRedirect(_m: MarketContext, fromSlug: string) {
    this.redirects.delete(fromSlug);
    return Promise.resolve();
  }
}

class MemoryLayouts implements PageLayoutRepository {
  readonly rows = new Map<string, SavedPageLayout>();
  list() {
    return Promise.resolve([...this.rows.values()].reverse());
  }
  find(_m: MarketContext, layoutId: Id<'StorefrontPageLayout'>) {
    return Promise.resolve(this.rows.get(layoutId) ?? null);
  }
  count() {
    return Promise.resolve(this.rows.size);
  }
  insert(_m: MarketContext, layout: SavedPageLayout) {
    this.rows.set(layout.id, structuredClone(layout));
    return Promise.resolve();
  }
  delete(_m: MarketContext, layoutId: Id<'StorefrontPageLayout'>) {
    return Promise.resolve(this.rows.delete(layoutId));
  }
}

describe.each([['AU'], ['ZZ']] as const)('storefront pages in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const clock = new FixedClock(T0);
  const gate = createUseCaseGate(markets, {
    check: (context: CallContext, declaration: AccessDeclaration) => {
      const actor = context.actor;
      const held =
        actor.kind === 'authenticated' && actor.accountId === PUBLISHER
          ? PUBLISHER_KEYS
          : actor.kind === 'authenticated' &&
              (actor.accountId === ADMIN || actor.accountId === ADMIN_TWO)
            ? ADMIN_KEYS
            : EDITOR_KEYS;
      const rule = declaration.rule;
      const allowed = rule.kind !== 'permissions' || rule.allOf.every((key) => held.includes(key));
      return Promise.resolve(
        allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      );
    },
  });
  const actor = (accountId: Id<'Account'>, population: 'admin' | 'seller' = 'admin') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      `sf-${accountId.slice(-4)}-abcd`,
    );
  const editor = actor(EDITOR);
  const admin = actor(ADMIN);
  const adminTwo = actor(ADMIN_TWO);
  const buyer = testCallContext(market, 'anonymous');

  let pages: MemoryPages;
  let audit: RecordingAudit;
  let deps: PageLayoutDependencies & SliderDependencies;
  /** Catalog's answer about categories; null: it could not answer. */
  let blockedTerms: readonly string[];
  /** The step-up actions spent, and whether the next one has no fresh code. */
  let spent: string[];
  let proofMissing: boolean;
  let outbox: RecordingOutbox;
  /** The page syncs asked, and the translations languages answers, by language. */
  let synced: { prefix: string; texts: readonly { key: string; english: string }[] }[];
  let translations: Record<string, Record<string, string>>;
  beforeEach(() => {
    outbox = new RecordingOutbox();
    synced = [];
    translations = {};
    blockedTerms = [];
    spent = [];
    proofMissing = false;
    pages = new MemoryPages();
    audit = new RecordingAudit();
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      pages,
      layouts: new MemoryLayouts(),
      slides: new MemorySlides(),
      popups: undefined as never,
      showcases: new InMemoryShowcases(),
      sliders: new MemorySliderStore(),
      siteTargets: undefined as never,
      brands: undefined as never,
      claimTerms: undefined as never,
      offers: undefined as never,
      terms: undefined as never,
      blockedWords: { termsFor: () => blockedTerms },
      targets: new MemoryTargets(),
      areas: undefined as never,
      menuTargets: {
        categories: () => Promise.resolve([]),
        publishedProducts: () => Promise.resolve(null),
        sellers: () => Promise.resolve(null),
        brands: () => Promise.resolve(null),
      },
      links: undefined as never,
      slideImages: new MemorySlideImageStore(),
      imageProcessor: undefined as never,
      objectStore: undefined as never,
      audit,
      stepUp: {
        consume: (context: CallContext, actionKey: string) => {
          spent.push(actionKey);
          return Promise.resolve(
            proofMissing
              ? err({ code: 'second-factor.required' as const, actionKey })
              : ok({ sessionId: id<'Session'>(0x61), verifiedAt: T0 } as never),
          );
        },
      },
      outbox,
      pageTranslations: {
        reviewedKeys: () => Promise.resolve(null),
        sync: (_context, prefix, texts) => {
          synced.push({ prefix, texts });
          return Promise.resolve({ ok: true });
        },
        texts: (_context, language, prefix) => {
          const all = translations[language];
          if (all === undefined) return Promise.resolve(null);
          return Promise.resolve(
            Object.fromEntries(Object.entries(all).filter(([key]) => key.startsWith(prefix))),
          );
        },
        textsOf: (_context, language, prefixes) => {
          const all = translations[language];
          if (all === undefined) return Promise.resolve(null);
          return Promise.resolve(
            Object.fromEntries(
              Object.entries(all).filter(([key]) => prefixes.some((p) => key.startsWith(p))),
            ),
          );
        },
      },
      ids: new SequenceIdGenerator(clock),
      siteOffers: { describeMany: () => Promise.resolve(new Map()) },
      clock,
    };
  });

  type Answer =
    | { readonly ok: true; readonly value: unknown }
    | { readonly ok: false; readonly error: unknown };
  type Runnable = new (
    g: typeof gate,
    d: PageLayoutDependencies & SliderDependencies,
  ) => { execute(c: CallContext, i: never): Promise<Answer> };
  const run = (type: Runnable, context: CallContext, input: unknown): Promise<Answer> =>
    new type(gate, deps).execute(context, input as never);
  const value = async <T>(promise: Promise<Answer>): Promise<T> => {
    const result = await promise;
    if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
    return result.value as T;
  };
  const errorOf = async (promise: Promise<Answer>) => {
    const result = await promise;
    return result.ok ? 'allowed' : result.error;
  };
  const newPage = {
    templateKey: 'campaign-landing',
    title: 'Eid specials',
    slug: 'eid-specials',
  };
  const shelf = { module: 'product-shelf', config: { source: { kind: 'bestsellers' }, limit: 6 } };
  const published = (key: string) =>
    value<{
      kind: string;
      page: { versionNo: number | null; slots: { key: string; modules: { module: string }[] }[] };
    }>(run(ViewPublishedStorefrontPage, buyer, { key }));
  const landing = (slug: string) => run(ViewPublishedLandingPage, buyer, { slug });
  /** The draft as a publisher reviews it: its version number and last change time. */
  const reviewed = async (page: string) => {
    const view = await value<PageDetailView>(run(ViewStorefrontPage, admin, { page }));
    return {
      versionNo: view.draft.versionNo ?? 1,
      updatedAt: (view.draft.updatedAt ?? T0).toString(),
    };
  };
  const publish = async (context: CallContext, page: string) =>
    run(PublishStorefrontPage, context, { page, body: await reviewed(page) });

  it('lists every system page as defaults, then the landing pages; the catalogue is code', async () => {
    const list = await value<{ systemKey: string | null; status: string }[]>(
      run(ListStorefrontPages, editor, {}),
    );
    expect(list.map((p) => p.systemKey)).toContain('home');
    expect(list.every((p) => p.status === 'default')).toBe(true);
    const catalogue = await value<{ modules: { key: string }[] }>(
      run(ViewStorefrontCatalogue, editor, {}),
    );
    expect(catalogue.modules.map((m) => m.key)).toContain('faq');
  });

  it("serves a never-edited home page from its template's defaults", async () => {
    const home = await published('home');
    expect(home.page.versionNo).toBeNull();
    expect(home.page.slots.find((s) => s.key === 'main')!.modules.map((m) => m.module)).toEqual([
      'product-shelf',
      'product-shelf',
      'sellers-near-you',
    ]);
    expect(pages.pages.size).toBe(0);
  });

  it('takes a library picture on a module only when it exists, and serves its paths (page editor 2.4)', async () => {
    const imageId = '01990000-0000-7000-8000-0000000000c3';
    const tiles = {
      module: 'tiles',
      config: {
        items: [
          { title: 'Dates', href: '/c/dates', image: { ref: imageId, alt: 'Dates' } },
          { title: 'Rice', href: '/c/rice' },
        ],
      },
    };
    const refused = await errorOf(
      run(AddStorefrontModule, editor, { page: 'home', slot: 'main', body: tiles }),
    );
    expect(refused).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'main[3].config.items[0].image.ref', code: 'not-found' }],
    });
    await (deps.slideImages as MemorySlideImageStore).insert(market, {
      id: imageId as never,
      uploaderAccountId: id<'Account'>(1),
      hasMobile: true,
      width: 1920,
      height: 720,
      uploadedBytes: 10,
      createdAt: T0,
      renditions: [],
    });
    await value<PageDetailView>(
      run(AddStorefrontModule, editor, { page: 'home', slot: 'main', body: tiles }),
    );
    await value<PageDetailView>(publish(admin, 'home'));
    const home = await published('home');
    const tile = home.page.slots
      .find((s) => s.key === 'main')!
      .modules.find((m) => m.module === 'tiles') as unknown as {
      config: { items: { image: Record<string, string> }[] };
    };
    expect(tile.config.items[0]!.image.mobileUrl).toBe(
      `/storefront/slide-images/${code}/${imageId}/mobile`,
    );
    expect(tile.config.items[0]!.image.desktopUrl).toBe(
      `/storefront/slide-images/${code}/${imageId}/desktop`,
    );
  });

  describe('sliders on a page (slider design v5, PR 1.2)', () => {
    const sliders = () => deps.sliders as MemorySliderStore;
    const slide = (n: number, headline: string, target: SliderSlide['target'] = null) => ({
      id: id<'StorefrontSlide'>(n),
      style: 'beside' as const,
      textSide: 'start' as const,
      background: 'plain' as const,
      picture: null,
      label: null,
      headline,
      text: null,
      buttonLabel: null,
      target,
      when: { kind: 'always' as const },
      show: { device: 'all' as const, categories: [], sellers: [] },
      sponsored: false,
    });
    /** A slider with a draft and, unless `published` is false, the same slides published. */
    const sliderIn = async (
      target: MarketContext,
      n: number,
      slides: readonly SliderSlide[] = [slide(1, 'Eid table')],
      published = true,
    ) => {
      const sliderId = id<'StorefrontSlider'>(0x5100 + n);
      const record = {
        kind: 'draft' as const,
        document: { ...EMPTY_SLIDER, slides },
        restoredFrom: null,
        changedAt: T0,
        changedBy: ADMIN,
      };
      const name = `Slider ${n}`;
      await sliders().create(target, { id: sliderId, name }, { ...record, version: 1 });
      if (published) {
        await sliders().append(target, sliderId, { ...record, version: 2, kind: 'published' });
      }
      return sliderId;
    };
    const add = (sliderId: string, slot = 'top', page = 'home') =>
      run(AddStorefrontModule, editor, {
        page,
        slot,
        body: { module: 'slider', config: { sliderId } },
      });
    const shown = async (page = 'home', language?: string) =>
      (
        await value<{ page: { sliders: PublicSlider[] } }>(
          run(ViewPublishedStorefrontPage, buyer, { key: page, language }),
        )
      ).page.sliders;
    const archive = (sliderId: string) =>
      archiveSlider(deps, admin, sliderId, { expectedVersion: 2 });

    it('serves the live slides inside the page, once the page is published', async () => {
      const sliderId = await sliderIn(market, 1);
      await value(add(sliderId));
      expect(await shown()).toEqual([]);
      await value(publish(admin, 'home'));
      const [slider] = await shown();
      expect(slider).toEqual({
        id: sliderId,
        view: 'hero',
        display: {
          height: EMPTY_SLIDER.display.height,
          indicator: EMPTY_SLIDER.display.indicator,
          autoplay: EMPTY_SLIDER.display.autoplay,
          seconds: EMPTY_SLIDER.display.seconds,
          cardsPerView: EMPTY_SLIDER.display.cardsPerView,
          cardShape: EMPTY_SLIDER.display.cardShape,
        },
        heading: null,
        slides: [
          {
            id: id(1),
            style: 'beside',
            textSide: 'start',
            background: 'plain',
            image: null,
            label: null,
            headline: 'Eid table',
            text: null,
            buttonLabel: null,
            href: null,
            sponsored: false,
            // Not a slide that follows an offer (PR 1.5): no offer line.
            offer: null,
            device: 'all',
          },
        ],
      });
      // A pause and a switched-off slide act at once, without a new page version.
      const stamp = { at: T0, by: ADMIN };
      await sliders().setPaused(market, sliderId, true, stamp);
      expect(await shown()).toEqual([]);
      await sliders().setPaused(market, sliderId, false, stamp);
      await sliders().switchSlide(market, sliderId, id(1), false, stamp);
      expect(await shown()).toEqual([]);
    });

    it('shows a slide of a campaign only while the campaign runs (marketing plan PR 4.2)', async () => {
      const campaigns = new MemoryCampaignDisplay();
      deps = { ...deps, campaignDisplay: campaigns };
      const sliderId = await sliderIn(market, 1, [slide(1, 'Eid table'), slide(2, 'Every day')]);
      await value(add(sliderId));
      await value(publish(admin, 'home'));
      const headlines = async () =>
        (await shown()).flatMap((one) => one.slides.map(({ headline }) => headline));
      const now = deps.clock.now();
      const hour = (n: number) => now.add({ hours: n });
      campaigns.hold(slideRef(sliderId, id(1)), { start: hour(1), end: hour(2) });
      expect(await headlines()).toEqual(['Every day']);
      campaigns.hold(slideRef(sliderId, id(1)), { start: hour(-1), end: hour(2) });
      expect(await headlines()).toEqual(['Eid table', 'Every day']);
      // Another slider that holds a slide of the same id is another piece of content.
      campaigns.times.clear();
      campaigns.hold(slideRef(id(0x77), id(1)), { start: hour(-2), end: hour(-1) });
      expect(await headlines()).toEqual(['Eid table', 'Every day']);
      campaigns.down = true;
      expect(await shown()).toEqual([]);
    });

    it('leaves out a slider that was never published, and shows it once it is', async () => {
      const sliderId = await sliderIn(market, 2, [slide(1, 'Eid table')], false);
      await value(add(sliderId));
      await value(publish(admin, 'home'));
      expect(await shown()).toEqual([]);
      const draft = (await sliders().versions(market, [{ sliderId, version: 1 }])).get(
        `${sliderId}:1`,
      )!;
      await sliders().append(market, sliderId, {
        ...draft,
        document: draft.document!,
        version: 2,
        kind: 'published',
      });
      expect(await shown()).toHaveLength(1);
    });

    it('refuses an unknown slider and one of another Market', async () => {
      for (const sliderId of [
        id(0x5199),
        await sliderIn(testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default'), 3),
      ]) {
        expect(await errorOf(add(sliderId))).toEqual({
          code: 'validation.failed',
          fields: [{ path: 'slots.top[0].config.sliderId', code: 'not-found' }],
        });
      }
    });

    it('holds a slider once per page, in any slot, switched on or off', async () => {
      const sliderId = await sliderIn(market, 5);
      const again = (path: string) => ({
        code: 'validation.failed',
        fields: [{ path, code: 'already-on-page' }],
      });
      await value(add(sliderId));
      expect(await errorOf(add(sliderId, 'top'))).toEqual(again('slots.top[1].config.sliderId'));
      // Before the first one too: the new place is refused, not the one that was there.
      expect(
        await errorOf(
          run(AddStorefrontModule, editor, {
            page: 'home',
            slot: 'top',
            body: { module: 'slider', config: { sliderId }, position: 0, enabled: false },
          }),
        ),
      ).toEqual(again('slots.top[0].config.sliderId'));
      expect(await errorOf(add(sliderId, 'main'))).toMatchObject({
        fields: [{ code: 'already-on-page' }],
      });
      // Pointing another module at it is a second place as well.
      const other = await value<PageDetailView>(add(await sliderIn(market, 6)));
      expect(
        await errorOf(
          run(UpdateStorefrontModule, editor, {
            page: 'home',
            slot: 'top',
            placementId: other.draft.placements.top![1]!.id,
            body: { config: { sliderId } },
          }),
        ),
      ).toEqual(again('slots.top[1].config.sliderId'));
      // Another page may hold it.
      await value(add(sliderId, 'top', 'offers'));
    });

    it('refuses a version that names one slider twice, as a restore or a publish checks it', async () => {
      const sliderId = await sliderIn(market, 7);
      const place = (n: number) => ({
        id: id(n),
        module: 'slider' as const,
        enabled: true,
        config: { sliderId },
        revision: 1,
      });
      expect(
        await sliderProblems(deps, admin, { top: [place(0x71)], main: [place(0x72)] }),
      ).toEqual([{ path: 'slots.main[0].config.sliderId', code: 'already-on-page' }]);
    });

    it('holds at most 6 sliders on one page', async () => {
      for (let n = 0; n < 6; n += 1) await value(add(await sliderIn(market, 0x10 + n), 'main'));
      expect(await errorOf(add(await sliderIn(market, 0x20), 'main'))).toEqual({
        code: 'storefront.page-sliders-full',
      });
    });

    it('does not let a slider be archived while a draft or a published page holds it', async () => {
      const sliderId = await sliderIn(market, 4);
      const detail = await value<PageDetailView>(add(sliderId));
      await sliders().setPaused(market, sliderId, true, { at: T0, by: ADMIN });
      expect(await archive(sliderId)).toEqual({
        ok: false,
        error: { code: 'storefront.slider-in-use' },
      });
      await value(publish(admin, 'home'));
      await value(
        run(RemoveStorefrontModule, editor, {
          page: 'home',
          slot: 'top',
          placementId: detail.draft.placements.top![0]!.id,
        }),
      );
      // Gone from the draft, still on the published page.
      expect((await archive(sliderId)).ok).toBe(false);
      await value(publish(admin, 'home'));
      expect((await archive(sliderId)).ok).toBe(true);
      expect(await errorOf(add(sliderId))).toMatchObject({ code: 'validation.failed' });
    });
  });

  it('lets an editor build a draft that buyers see only after a platform admin publishes it', async () => {
    const draft = await value<PageDetailView>(
      run(AddStorefrontModule, editor, {
        page: 'home',
        slot: 'main',
        body: { ...shelf, position: 0 },
      }),
    );
    expect(draft.draft.placements.main).toHaveLength(4);
    expect((await published('home')).page.versionNo).toBeNull();

    expect(await errorOf(publish(editor, 'home'))).toEqual({
      code: 'access.denied',
    });
    const done = await value<PageDetailView>(publish(admin, 'home'));
    expect(done.published?.versionNo).toBe(1);
    const home = await published('home');
    expect(home.page.versionNo).toBe(1);
    expect(home.page.slots.find((s) => s.key === 'main')!.modules).toHaveLength(4);
    expect(audit.entries.map((e) => e.action)).toEqual([
      'storefront.page.create',
      'storefront.draft.change',
      'storefront.page.publish',
    ]);
  });

  it('serves a footer information page only once published, with its body text and FAQ', async () => {
    const before = await published('terms');
    expect(before.page.versionNo).toBeNull();
    expect(before.page.slots.flatMap((s) => s.modules)).toEqual([]);
    const text = {
      module: 'text-block',
      config: {
        blocks: [
          { type: 'heading', level: 2, text: 'Who we are' },
          { type: 'paragraph', spans: [{ text: 'Mondapac runs this site.' }] },
        ],
      },
    };
    const faq = {
      module: 'faq',
      config: {
        items: [{ question: 'Can I return food?', answer: [{ text: 'If it is faulty, yes.' }] }],
      },
    };
    await value(run(AddStorefrontModule, editor, { page: 'terms', slot: 'body', body: text }));
    await value(run(AddStorefrontModule, editor, { page: 'terms', slot: 'faq', body: faq }));
    expect((await published('terms')).page.versionNo).toBeNull();
    // A banner or a product shelf has no place on an information page.
    expect(
      await errorOf(run(AddStorefrontModule, editor, { page: 'terms', slot: 'body', body: shelf })),
    ).toMatchObject({ code: 'validation.failed' });
    await value(publish(admin, 'terms'));
    const after = await published('terms');
    expect(after.page.versionNo).toBe(1);
    expect(after.page.slots.map((s) => [s.key, s.modules.map((m) => m.module)])).toEqual([
      ['body', ['text-block']],
      ['faq', ['faq']],
    ]);
    // Other footer pages are still unpublished.
    expect((await published('privacy')).page.versionNo).toBeNull();
  });

  it('has a second admin publish a legal page: never one who changed its draft', async () => {
    const text = {
      module: 'text-block',
      config: { blocks: [{ type: 'paragraph', spans: [{ text: 'We keep your data safe.' }] }] },
    };
    const first = await value<PageDetailView>(
      run(AddStorefrontModule, admin, { page: 'privacy', slot: 'body', body: text }),
    );
    expect(first.legal).toBe(true);
    expect(first.draft.editedByYou).toBe(true);
    // The editor then changes the same draft: the admin still changed it earlier.
    await value(run(AddStorefrontModule, editor, { page: 'privacy', slot: 'body', body: text }));
    expect(await errorOf(publish(admin, 'privacy'))).toEqual({ code: 'storefront.page-own-draft' });
    const seen = await value<PageDetailView>(
      run(ViewStorefrontPage, adminTwo, { page: 'privacy' }),
    );
    expect(seen.draft.editedByYou).toBe(false);
    expect(spent).toEqual([]);
    // The second admin needs a fresh two-step code: without one nothing is published.
    proofMissing = true;
    expect(await errorOf(publish(adminTwo, 'privacy'))).toEqual({
      code: 'second-factor.required',
      actionKey: 'storefront.legal-page.publish',
    });
    expect((await published('privacy')).page.versionNo).toBeNull();
    proofMissing = false;
    const done = await value<PageDetailView>(publish(adminTwo, 'privacy'));
    expect(done.published?.versionNo).toBe(1);
    expect((await published('privacy')).page.versionNo).toBe(1);

    // A page that is not legal: the admin who changed it may publish it.
    await value(run(AddStorefrontModule, admin, { page: 'help', slot: 'body', body: text }));
    const help = await value<PageDetailView>(publish(admin, 'help'));
    expect(help.legal).toBe(false);
    expect(help.published?.versionNo).toBe(1);
    // Only the legal publishes asked for a code.
    expect(spent).toEqual(['storefront.legal-page.publish', 'storefront.legal-page.publish']);
  });

  it("starts a legal page's first draft from the Market's starting text, never served until published", async () => {
    const seeded = {
      module: 'text-block' as const,
      config: {
        blocks: [{ type: 'paragraph', spans: [{ text: 'Sold by {{Legal entity name}}.' }] }],
      },
    };
    const asked: string[] = [];
    deps = {
      ...deps,
      pageSeeds: {
        forPage: (context, key) => {
          asked.push(`${context.marketId}:${key}`);
          return key === 'seller-terms' ? { body: [seeded] } : null;
        },
      },
    };
    // An admin opening the never-edited page reads the starting text as its draft.
    const opened = await value<PageDetailView>(
      run(ViewStorefrontPage, adminTwo, { page: 'seller-terms' }),
    );
    expect(opened.draft.versionNo).toBeNull();
    expect(opened.draft.placements.body!.map((p) => p.config)).toEqual([seeded.config]);
    expect(asked).toContain(`${market.marketId}:seller-terms`);
    // Buyers never see it: the page is still unpublished ("coming soon").
    const before = await published('seller-terms');
    expect(before.page.versionNo).toBeNull();
    expect(before.page.slots.flatMap((s) => s.modules)).toEqual([]);
    // A page without a starting text keeps the template's empty default.
    const terms = await value<PageDetailView>(run(ViewStorefrontPage, adminTwo, { page: 'terms' }));
    expect(terms.draft.placements.body).toEqual([]);

    // The first change makes version 1 from the starting text.
    const faq = {
      module: 'faq',
      config: { items: [{ question: 'Who sells?', answer: [{ text: 'Each seller.' }] }] },
    };
    const draft = await value<PageDetailView>(
      run(AddStorefrontModule, editor, { page: 'seller-terms', slot: 'faq', body: faq }),
    );
    expect(draft.draft.versionNo).toBe(1);
    const [text] = draft.draft.placements.body!;
    expect(text!.config).toEqual(seeded.config);

    // A gap left in double curly brackets blocks the publish, naming the module.
    expect(await errorOf(publish(adminTwo, 'seller-terms'))).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'slots.body[0]', code: 'placeholder' }],
    });
    expect((await published('seller-terms')).page.versionNo).toBeNull();
    await value(
      run(UpdateStorefrontModule, editor, {
        page: 'seller-terms',
        slot: 'body',
        placementId: text!.id,
        body: {
          config: {
            blocks: [{ type: 'paragraph', spans: [{ text: 'Sold by Example Pty Ltd.' }] }],
          },
        },
      }),
    );
    const done = await value<PageDetailView>(publish(adminTwo, 'seller-terms'));
    expect(done.published?.versionNo).toBe(1);
    expect((await published('seller-terms')).page.versionNo).toBe(1);
  });

  it('tells legal which version of a legal page people read, with a hash of its content', async () => {
    const versionOf = (key: string) =>
      value<LegalPageVersion | null>(run(ViewLegalPageVersion, editor, { key }));
    const text = (words: string) => ({
      module: 'text-block',
      config: { blocks: [{ type: 'paragraph', spans: [{ text: words }] }] },
    });
    await value(
      run(AddStorefrontModule, editor, {
        page: 'seller-terms',
        slot: 'body',
        body: text('Sold by Example Pty Ltd.'),
      }),
    );
    // A draft is not a version anybody can accept.
    expect(await versionOf('seller-terms')).toBeNull();
    await value(publish(adminTwo, 'seller-terms'));
    const first = await versionOf('seller-terms');
    const row = [...pages.versionRows.values()].find((v) => v.state === 'published')!;
    expect(first).toEqual({
      versionId: row.id,
      versionNo: 1,
      publishedAt: row.publishedAt,
      textHash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) as string,
    });
    expect(await versionOf('seller-terms')).toEqual(first);

    // The next draft changes nothing until it is published; then the version and the hash move.
    await value(
      run(AddStorefrontModule, editor, {
        page: 'seller-terms',
        slot: 'body',
        body: text('A new sentence.'),
      }),
    );
    expect(await versionOf('seller-terms')).toEqual(first);
    await value(publish(adminTwo, 'seller-terms'));
    const second = await versionOf('seller-terms');
    expect(second?.versionNo).toBe(2);
    expect(second?.textHash).not.toBe(first?.textHash);

    // The hash does not depend on the order in which the database returns the keys.
    const now = [...pages.versionRows.values()].find((v) => v.state === 'published')!;
    const turned = (input: unknown): unknown =>
      Array.isArray(input)
        ? input.map(turned)
        : input !== null && typeof input === 'object'
          ? Object.fromEntries(
              Object.entries(input)
                .reverse()
                .map(([key, inner]) => [key, turned(inner)]),
            )
          : input;
    pages.versionRows.set(now.id, {
      ...now,
      placements: turned(now.placements),
    });
    expect((await versionOf('seller-terms'))?.textHash).toBe(second?.textHash);

    // Only legal pages: help is published, and has no version to accept.
    await value(
      run(AddStorefrontModule, admin, { page: 'help', slot: 'body', body: text('Help.') }),
    );
    await value(publish(admin, 'help'));
    expect(await versionOf('help')).toBeNull();
    expect(await versionOf('no-such-page')).toBeNull();
  });

  it('hands a published information page to translation and serves its Reviewed translations', async () => {
    const system = testCallContext(market, 'system');
    const text = {
      module: 'text-block',
      config: {
        blocks: [
          { type: 'heading', level: 2, text: "Who's {we}" },
          {
            type: 'paragraph',
            spans: [
              { text: 'Read our' },
              { text: 'returns policy', href: '/help/returns' },
              { text: 'first' },
              { text: '.' },
            ],
          },
          { type: 'list', items: [[{ text: 'Fresh' }], [{ text: 'Local' }]] },
        ],
      },
    };
    const faq = {
      module: 'faq',
      config: { items: [{ question: 'Can I return food?', answer: [{ text: 'If faulty.' }] }] },
    };
    await value(run(AddStorefrontModule, editor, { page: 'help', slot: 'body', body: text }));
    await value(run(AddStorefrontModule, editor, { page: 'help', slot: 'faq', body: faq }));
    // A page with no translatable texts (offers) publishes without an event.
    await value(run(AddStorefrontModule, editor, { page: 'offers', slot: 'main', body: shelf }));
    await value(publish(admin, 'offers'));
    expect(outbox.types).toEqual([]);
    const done = await value<PageDetailView>(publish(admin, 'help'));
    expect(outbox.types).toEqual(['storefront.info-page-published.v1']);
    const event = outbox.appended[0]!;
    expect(event.aggregateId).toBe(done.id);
    expect(event.payload).toEqual({ versionNo: 1 });

    // Only the system actor syncs; the buyer and an admin are refused.
    expect(await errorOf(run(SyncInfoPageTexts, admin, { pageId: done.id }))).toEqual({
      code: 'access.denied',
    });
    expect(await value(run(SyncInfoPageTexts, system, { pageId: done.id }))).toEqual({
      code: 'storefront.page-texts-synced',
      texts: 6,
    });
    const [{ prefix, texts }] = synced as [(typeof synced)[number]];
    expect(prefix).toBe('page.help.');
    const body = done.published!.placements.body![0]!.id;
    const ask = done.published!.placements.faq![0]!.id;
    expect(texts).toEqual([
      { key: `page.help.${body}.b0`, english: "Who''s '{'we'}'" },
      { key: `page.help.${body}.b1`, english: 'Read our <l1>returns policy</l1> first.' },
      { key: `page.help.${body}.b2.0`, english: 'Fresh' },
      { key: `page.help.${body}.b2.1`, english: 'Local' },
      { key: `page.help.${ask}.q0`, english: 'Can I return food?' },
      // The FAQ has no title, so it has no title text.
      { key: `page.help.${ask}.a0`, english: 'If faulty.' },
    ]);
    // A page that has no translatable texts, or an unknown id, is skipped.
    const offers = await value<PageDetailView>(run(ViewStorefrontPage, admin, { page: 'offers' }));
    expect(await value(run(SyncInfoPageTexts, system, { pageId: offers.id }))).toEqual({
      code: 'storefront.page-texts-skipped',
    });
    expect(await value(run(SyncInfoPageTexts, system, { pageId: 'nope' }))).toEqual({
      code: 'storefront.page-texts-skipped',
    });

    // A buyer reading in Farsi gets the Reviewed texts; links keep their English address.
    translations = {
      fa: {
        [`page.help.${body}.b0`]: 'ما که هستیم',
        [`page.help.${body}.b1`]: 'پیش از هر چیز <l1>سیاست بازگشت</l1> را بخوانید.',
        // A text that names a link the English lacks keeps the English.
        [`page.help.${body}.b2.0`]: '<l7>تازه</l7>',
        [`page.help.${ask}.q0`]: 'آیا غذا را می‌توان پس داد؟',
      },
    };
    const read = (language?: string) =>
      value<{ page: { language: string | null; slots: { modules: { config: unknown }[] }[] } }>(
        run(ViewPublishedStorefrontPage, buyer, { key: 'help', language }),
      );
    const fa = await read('fa');
    expect(fa.page.language).toBe('fa');
    expect(fa.page.slots[0]!.modules[0]!.config).toEqual({
      blocks: [
        { type: 'heading', level: 2, text: 'ما که هستیم' },
        {
          type: 'paragraph',
          spans: [
            { text: 'پیش از هر چیز' },
            { text: 'سیاست بازگشت', href: '/help/returns' },
            { text: 'را بخوانید.' },
          ],
        },
        { type: 'list', items: [[{ text: 'Fresh' }], [{ text: 'Local' }]] },
      ],
    });
    expect(fa.page.slots[1]!.modules[0]!.config).toMatchObject({
      items: [{ question: 'آیا غذا را می‌توان پس داد؟', answer: [{ text: 'If faulty.' }] }],
    });
    // No language, a language with no translations or a malformed one: the English.
    for (const language of [undefined, 'ar', 'FA!']) {
      const english = await read(language);
      expect(english.page.language).toBeNull();
      expect(english.page.slots[0]!.modules[0]!.config).toEqual(text.config);
    }
  });

  it('hands no text of a legal page to translation, and serves its English in every language', async () => {
    const system = testCallContext(market, 'system');
    const text = {
      module: 'text-block',
      config: { blocks: [{ type: 'paragraph', spans: [{ text: 'We keep your data safe.' }] }] },
    };
    await value(run(AddStorefrontModule, editor, { page: 'terms', slot: 'body', body: text }));
    const done = await value<PageDetailView>(publish(admin, 'terms'));
    expect(outbox.types).toEqual([]);
    expect(await value(run(SyncInfoPageTexts, system, { pageId: done.id }))).toEqual({
      code: 'storefront.page-texts-skipped',
    });
    expect(synced).toEqual([]);

    // A translation approved before the legal pages became English only is not shown any more.
    const id = done.published!.placements.body![0]!.id;
    translations = {
      fa: { [`legal.terms.${id}.b0`]: 'متن قدیمی', [`page.terms.${id}.b0`]: 'متن قدیمی' },
    };
    const read = await value<{
      page: { language: string | null; slots: { modules: { config: unknown }[] }[] };
    }>(run(ViewPublishedStorefrontPage, buyer, { key: 'terms', language: 'fa' }));
    expect(read.page.language).toBeNull();
    expect(read.page.slots[0]!.modules[0]!.config).toEqual(text.config);
  });

  it('edits, switches off, reorders and removes modules; a switched-off module is not served', async () => {
    const start = await value<PageDetailView>(run(ViewStorefrontPage, editor, { page: 'home' }));
    expect(start.draft.versionNo).toBeNull();
    const added = await value<PageDetailView>(
      run(AddStorefrontModule, editor, { page: 'home', slot: 'main', body: shelf }),
    );
    const ids = added.draft.placements.main!.map((p) => p.id);
    const first = ids[0]!;
    await value(
      run(UpdateStorefrontModule, editor, {
        page: 'home',
        slot: 'main',
        placementId: first,
        body: { enabled: false },
      }),
    );
    await value(
      run(ReorderStorefrontModules, editor, {
        page: 'home',
        slot: 'main',
        placementIds: [...ids].reverse(),
      }),
    );
    const removed = await value<PageDetailView>(
      run(RemoveStorefrontModule, editor, {
        page: 'home',
        slot: 'main',
        placementId: ids[1],
      }),
    );
    expect(removed.draft.placements.main!.map((p) => p.id)).toEqual([ids[3], ids[2], first]);
    await value(publish(admin, 'home'));
    const served = (await published('home')).page.slots.find((s) => s.key === 'main')!.modules;
    expect(served).toHaveLength(2);
    expect(
      await errorOf(
        run(UpdateStorefrontModule, editor, {
          page: 'home',
          slot: 'main',
          placementId: first,
          body: { config: { source: { kind: 'nope' } } },
        }),
      ),
    ).toMatchObject({ code: 'validation.failed' });
    expect(
      await errorOf(run(AddStorefrontModule, editor, { page: 'home', slot: 'nope', body: shelf })),
    ).toEqual({ code: 'storefront.slot-not-found' });
  });

  describe('sections and columns (page editor PR 2.1)', () => {
    type Sections = Record<string, { id: string; columns: { modules: string[] }[] }[]>;
    const section = (id: string, preset: string, columns: string[][], extra = {}) => ({
      id,
      preset,
      columns: columns.map((modules) => ({ modules })),
      ...extra,
    });
    const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const setLayout = (page: string, layoutRevision: unknown, layout: unknown) =>
      run(SetStorefrontPageLayout, editor, { page, body: { layoutRevision, layout } });
    const banner = {
      module: 'banner',
      config: { title: 'Dates', image: { ref: 'dates', alt: 'Dates' } },
    };

    /** Home with a banner added: the implied layout and the main slot's ids. */
    const homeWithBanner = async () => {
      const added = await value<PageDetailView>(
        run(AddStorefrontModule, editor, { page: 'home', slot: 'main', body: banner }),
      );
      const [s1, s2, near, b] = added.draft.placements.main!.map((p) => p.id);
      return { added, s1: s1!, s2: s2!, near: near!, b: b! };
    };

    it('answers an implied layout and the page rules until a layout is stored', async () => {
      const view = await value<PageDetailView>(run(ViewStorefrontPage, editor, { page: 'home' }));
      expect(view.draft.layoutStored).toBe(false);
      expect(view.draft.layoutRevision).toBe(1);
      expect(view.layoutRules).toMatchObject({ maxColumns: 4, maxSections: 20, maxModules: 40 });
      const main = view.draft.layout!.main!;
      expect(main.map((entry) => entry.id)).toEqual(view.draft.placements.main!.map((p) => p.id));
      expect(main.every((entry) => entry.preset === 'one')).toBe(true);
      const product = await value<PageDetailView>(
        run(ViewStorefrontPage, editor, { page: 'product' }),
      );
      expect(product.layoutRules?.maxColumns).toBe(1);
    });

    it('takes the first change of a page nobody edited yet with the ids its view showed', async () => {
      const view = async (page: string) =>
        value<PageDetailView>(run(ViewStorefrontPage, editor, { page }));
      const seen = await view('home');
      const ids = seen.draft.placements.main!.map((p) => p.id);
      expect(ids.every((id) => parseId(id).ok)).toBe(true);
      expect(new Set(ids).size).toBe(ids.length);
      // The same page answers the same ids, another page answers other ones.
      expect((await view('home')).draft.placements).toEqual(seen.draft.placements);
      const product = Object.values((await view('product')).draft.placements).flat();
      expect(product.some((p) => ids.includes(p.id))).toBe(false);

      // Add section: the shown layout with one empty section more.
      const base = seen.draft.layout as unknown as Sections;
      const main = [...(base.main as unknown[]), section(uuid(1), 'halves', [[], []])];
      const stored = await value<PageDetailView>(setLayout('home', 1, { ...base, main }));
      expect(stored.draft.placements.main!.map((p) => p.id)).toEqual(ids);
      expect(stored.draft.layout!.main!).toHaveLength(ids.length + 1);
    });

    it('gives the same page of another Market other starting ids', async () => {
      const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
      const otherEditor = testCallContext(
        other,
        testAuthenticatedActor(other, {
          population: 'admin',
          accountId: ADMIN,
          sessionId: id<'Session'>(0x61),
          sellerId: null,
        }),
      );
      const idsFor = async (context: CallContext) =>
        Object.values(
          (await value<PageDetailView>(run(ViewStorefrontPage, context, { page: 'home' }))).draft
            .placements,
        )
          .flat()
          .map((p) => p.id);
      const here = await idsFor(editor);
      const there = await idsFor(otherEditor);
      expect(here.length).toBeGreaterThan(0);
      expect(there.some((p) => here.includes(p))).toBe(false);
    });

    it('changes and removes a module of a page nobody edited yet', async () => {
      const seen = await value<PageDetailView>(run(ViewStorefrontPage, editor, { page: 'home' }));
      const [first, ...rest] = seen.draft.placements.main!.map((p) => p.id);
      const off = await value<PageDetailView>(
        run(UpdateStorefrontModule, editor, {
          page: 'home',
          slot: 'main',
          placementId: first,
          body: { enabled: false, revision: 1 },
        }),
      );
      expect(off.draft.placements.main![0]).toMatchObject({ id: first, enabled: false });
      const removed = await value<PageDetailView>(
        run(RemoveStorefrontModule, editor, { page: 'home', slot: 'main', placementId: first }),
      );
      expect(removed.draft.placements.main!.map((p) => p.id)).toEqual(rest);
    });

    it('stores a layout only at the current revision, derives the order from it and audits the conversion', async () => {
      const { added, s1, s2, near, b } = await homeWithBanner();
      expect(added.draft.layoutRevision).toBe(2);
      const base = added.draft.layout as unknown as Sections;
      const main = [
        section(uuid(1), 'two-thirds-one-third', [[s1], [b]], {
          background: 'tint',
          title: 'Deals',
        }),
        section(uuid(2), 'one', [[s2]]),
        section(uuid(3), 'halves', [[near], []]),
      ];
      expect(await errorOf(setLayout('home', 1, { ...base, main }))).toEqual({
        code: 'storefront.layout-changed',
      });
      expect(await errorOf(setLayout('home', undefined, { ...base, main }))).toMatchObject({
        code: 'validation.failed',
      });
      const stored = await value<PageDetailView>(setLayout('home', 2, { ...base, main }));
      expect(stored.draft.layoutStored).toBe(true);
      expect(stored.draft.layoutRevision).toBe(3);
      expect(stored.draft.placements.main!.map((p) => p.id)).toEqual([s1, b, s2, near]);
      expect(audit.entries.map((e) => e.action)).toContain('storefront.page.layout-convert');

      // A product shelf needs two thirds; a column of one third refuses it.
      const narrow = [section(uuid(1), 'two-thirds-one-third', [[b], [s1]]), main[1], main[2]];
      expect(await errorOf(setLayout('home', 3, { ...base, main: narrow }))).toMatchObject({
        code: 'validation.failed',
        fields: [{ path: 'layout.main[0].columns[1].modules[0]', code: 'too-narrow' }],
      });
      // Every module exactly once.
      expect(
        await errorOf(setLayout('home', 3, { ...base, main: [main[0], main[1]] })),
      ).toMatchObject({ fields: [{ path: 'layout', code: 'missing-placement' }] });
      // With a stored layout only the layout command moves modules.
      expect(
        await errorOf(
          run(ReorderStorefrontModules, editor, {
            page: 'home',
            slot: 'main',
            placementIds: [near, s2, b, s1],
          }),
        ),
      ).toEqual({ code: 'storefront.page-has-layout' });
    });

    it("raises only a module's own revision on its edit and refuses a stale one", async () => {
      const { added, b } = await homeWithBanner();
      const revision = added.draft.placements.main!.find((p) => p.id === b)!.revision;
      const edit = (rev: number) =>
        run(UpdateStorefrontModule, editor, {
          page: 'home',
          slot: 'main',
          placementId: b,
          body: { enabled: false, revision: rev },
        });
      const done = await value<PageDetailView>(edit(revision));
      expect(done.draft.placements.main!.find((p) => p.id === b)!.revision).toBe(revision + 1);
      expect(done.draft.layoutRevision).toBe(added.draft.layoutRevision);
      expect(await errorOf(edit(revision))).toEqual({ code: 'storefront.module-changed' });
    });

    it('adds into a section column, removes a one-column section with its module, and serves shown sections only', async () => {
      const { added, s1, s2, near, b } = await homeWithBanner();
      const base = added.draft.layout as unknown as Sections;
      const main = [
        section(uuid(1), 'two-thirds-one-third', [[s1], [b]]),
        section(uuid(2), 'one', [[s2]]),
        section(uuid(3), 'halves', [[near], []], { shown: false }),
      ];
      await value(setLayout('home', 2, { ...base, main }));
      const into = await value<PageDetailView>(
        run(AddStorefrontModule, editor, {
          page: 'home',
          slot: 'main',
          body: { ...banner, layoutRevision: 3, target: { sectionId: uuid(1), column: 1 } },
        }),
      );
      const extra = into.draft.placements.main![2]!.id;
      expect(into.draft.layout!.main![0]!.columns[1]!.modules).toEqual([b, extra]);
      expect(into.draft.layoutRevision).toBe(4);
      expect(
        await errorOf(
          run(RemoveStorefrontModule, editor, {
            page: 'home',
            slot: 'main',
            placementId: s2,
            layoutRevision: 3,
          }),
        ),
      ).toEqual({ code: 'storefront.layout-changed' });
      const removed = await value<PageDetailView>(
        run(RemoveStorefrontModule, editor, {
          page: 'home',
          slot: 'main',
          placementId: s2,
          layoutRevision: 4,
        }),
      );
      expect(removed.draft.layout!.main!.map((entry) => entry.id)).toEqual([uuid(1), uuid(3)]);

      await value(publish(admin, 'home'));
      const home = await value<{
        page: {
          slots: { key: string; modules: { id: string }[] }[];
          layout: Record<string, { id: string; columns: { modules: string[] }[] }[]> | null;
        };
      }>(run(ViewPublishedStorefrontPage, buyer, { key: 'home' }));
      expect(home.page.layout!.main!.map((entry) => entry.id)).toEqual([uuid(1)]);
      // The hidden section's module is not served, even to a site that reads slots only.
      expect(home.page.slots.find((slot) => slot.key === 'main')!.modules.map((m) => m.id)).toEqual(
        [s1, b, extra],
      );
    });

    it('names the page in the public read, so the site can count its modules', async () => {
      const { added } = await homeWithBanner();
      expect(added.draft.versionNo).not.toBeNull();
      const detail = await value<PageDetailView>(run(ViewStorefrontPage, admin, { page: 'home' }));
      // Never published: the template's defaults carry no page id.
      const before = await value<{ page: { id: string | null } }>(
        run(ViewPublishedStorefrontPage, buyer, { key: 'home' }),
      );
      expect(before.page.id).toBeNull();
      await value(publish(admin, 'home'));
      const after = await value<{ page: { id: string | null } }>(
        run(ViewPublishedStorefrontPage, buyer, { key: 'home' }),
      );
      expect(after.page.id).toBe(detail.id);
    });

    it('starts a new draft above every earlier revision, so a revision from the old draft is stale', async () => {
      const { added, s1, s2, near, b } = await homeWithBanner();
      const base = added.draft.layout as unknown as Sections;
      const main = [
        section(uuid(1), 'two-thirds-one-third', [[s1], [b]]),
        section(uuid(2), 'one', [[s2]]),
        section(uuid(3), 'halves', [[near], []]),
      ];
      await value(setLayout('home', 2, { ...base, main }));
      const published = await value<PageDetailView>(publish(admin, 'home'));
      const v1 = published.versions.find((v) => v.state === 'published')!;
      // No draft now: the view answers the revision the next draft starts at.
      const view = await value<PageDetailView>(run(ViewStorefrontPage, editor, { page: 'home' }));
      expect(view.draft.versionNo).toBeNull();
      expect(view.draft.layoutRevision).toBe(4);
      // An editor still holding revision 3 of the published draft is refused, not overwritten.
      const swapped = [main[1], main[0], main[2]];
      expect(await errorOf(setLayout('home', 3, { ...base, main: swapped }))).toEqual({
        code: 'storefront.layout-changed',
      });
      const restore = (layoutRevision: unknown) =>
        run(RestoreStorefrontPageVersion, editor, {
          page: 'home',
          versionId: v1.id,
          layoutRevision,
        });
      expect(await errorOf(restore(3))).toEqual({ code: 'storefront.layout-changed' });
      expect(await errorOf(restore('x'))).toMatchObject({ code: 'validation.failed' });
      const restored = await value<PageDetailView>(restore(4));
      expect(restored.draft.layoutRevision).toBe(5);
      expect(restored.draft.layout!.main!.map((entry) => entry.id)).toEqual([
        uuid(1),
        uuid(2),
        uuid(3),
      ]);
    });

    it('refuses a shown section with nothing visible at publish, and columns a page does not allow', async () => {
      const { added, s1, s2, near, b } = await homeWithBanner();
      const base = added.draft.layout as unknown as Sections;
      await value(
        setLayout('home', 2, {
          ...base,
          main: [
            section(uuid(1), 'one', [[s1]]),
            section(uuid(2), 'halves', [[near], [b]]),
            section(uuid(4), 'one', [[s2]]),
          ],
        }),
      );
      await value(
        run(UpdateStorefrontModule, editor, {
          page: 'home',
          slot: 'main',
          placementId: s2,
          body: { enabled: false },
        }),
      );
      expect(await errorOf(publish(admin, 'home'))).toMatchObject({
        code: 'validation.failed',
        fields: [{ path: 'layout.main[2]', code: 'section-empty' }],
      });
      const product = await value<PageDetailView>(
        run(ViewStorefrontPage, editor, { page: 'product' }),
      );
      const layout = product.draft.layout as unknown as Sections;
      const slot = Object.keys(layout).find((key) => layout[key]!.length > 0);
      if (slot !== undefined) {
        const ids = layout[slot]!.flatMap((entry) => entry.columns.flatMap((c) => c.modules));
        expect(
          await errorOf(
            setLayout('product', 1, {
              ...layout,
              [slot]: [section(uuid(9), 'halves', [ids, []])],
            }),
          ),
        ).toMatchObject({ code: 'validation.failed' });
      }
    });

    it("translates a page's words and section titles: home and landing pages (PR 5.1)", async () => {
      const system = testCallContext(market, 'system');
      const { added, s1, s2, near, b } = await homeWithBanner();
      const base = added.draft.layout as unknown as Sections;
      const main = [
        section(uuid(1), 'one', [[b]], { title: "Today's {deals}" }),
        section(uuid(2), 'one', [[s1]], { title: null }),
        section(uuid(3), 'one', [[s2]]),
        section(uuid(4), 'one', [[near]], { shown: false, title: 'Hidden' }),
      ];
      const stored = await value<PageDetailView>(setLayout('home', 2, { ...base, main }));
      expect(stored.draft.layoutStored).toBe(true);
      outbox.appended.length = 0;
      const done = await value<PageDetailView>(publish(admin, 'home'));
      expect(outbox.types).toEqual(['storefront.info-page-published.v1']);
      expect(await value(run(SyncInfoPageTexts, system, { pageId: done.id }))).toMatchObject({
        code: 'storefront.page-texts-synced',
      });
      const [{ prefix, texts }] = synced as [(typeof synced)[number]];
      expect(prefix).toBe('page.home.');
      // Section titles first (the hidden section has none), then the banner's own words.
      expect(texts.map((entry) => entry.key)).toEqual([
        `page.home.section.${uuid(1)}.title`,
        `page.home.${b}.title`,
      ]);
      expect(texts[0]!.english).toBe("Today''s '{'deals'}'");

      translations = {
        fa: {
          [`page.home.section.${uuid(1)}.title`]: 'پیشنهادهای امروز',
          [`page.home.${b}.title`]: 'خرما',
          // A title that is too long for the site keeps the English.
          [`page.home.section.${uuid(2)}.title`]: 'x'.repeat(200),
        },
      };
      const read = (language?: string) =>
        value<{
          page: {
            language: string | null;
            textPrefix?: unknown;
            layout: Record<string, { id: string; title: string | null }[]> | null;
            slots: { modules: { id: string; config: Record<string, unknown> }[] }[];
          };
        }>(run(ViewPublishedStorefrontPage, buyer, { key: 'home', language }));
      const fa = await read('fa');
      expect(fa.page.language).toBe('fa');
      expect(fa.page.layout!.main![0]!.title).toBe('پیشنهادهای امروز');
      const mainSlot = fa.page.slots.find((slot) => slot.modules.some((m) => m.id === b))!;
      expect(mainSlot.modules.find((m) => m.id === b)!.config.title).toBe('خرما');
      const english = await read();
      expect(english.page.language).toBeNull();
      expect(english.page.layout!.main![0]!.title).toBe("Today's {deals}");

      // A landing page uses its id as the prefix, so a changed slug keeps its translations.
      const created = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
      await value(publish(admin, created.id!));
      synced.length = 0;
      await value(run(SyncInfoPageTexts, system, { pageId: created.id }));
      expect(synced[0]!.prefix).toBe(`page.l-${created.id}.`);
      const hero = created.draft.placements.hero![0]!.id;
      translations = { fa: { [`page.l-${created.id}.${hero}.title`]: 'ویژهٔ عید' } };
      const landingFa = await value<{
        page: { slots: { key: string; modules: { config: Record<string, unknown> }[] }[] };
      }>(run(ViewPublishedLandingPage, buyer, { slug: 'eid-specials', language: 'fa' }));
      expect(
        landingFa.page.slots.find((slot) => slot.key === 'hero')!.modules[0]!.config.title,
      ).toBe('ویژهٔ عید');
    });
  });

  it('warns of a blocked word in a draft module text, names the place, and saves all the same', async () => {
    blockedTerms = ['badword'];
    const added = await value<PageDetailView>(
      run(AddStorefrontModule, editor, {
        page: 'home',
        slot: 'main',
        body: {
          module: 'product-shelf',
          config: { title: 'A b.a.d.w.o.r.d shelf', source: { kind: 'bestsellers' }, limit: 6 },
        },
      }),
    );
    const placement = added.draft.placements.main!.find((p) => p.config.title !== undefined)!;
    expect(added.blockedFields).toEqual([
      { slot: 'main', placementId: placement.id, module: 'product-shelf', path: 'title' },
    ]);
    // An address or a source of the settings is never read as a text.
    expect(added.blockedFields.map((f) => f.path)).not.toContain('source.kind');
    blockedTerms = [];
    const again = await value<PageDetailView>(run(ViewStorefrontPage, editor, { page: 'home' }));
    expect(again.blockedFields).toEqual([]);
    expect(again.draft.placements.main!.some((p) => p.id === placement.id)).toBe(true);
  });

  it('refuses every change of a locked page, and publishing with nothing new', async () => {
    expect(
      await errorOf(
        run(AddStorefrontModule, editor, {
          page: 'checkout',
          slot: 'content',
          body: shelf,
        }),
      ),
    ).toEqual({ code: 'storefront.page-locked' });
    expect(await errorOf(publish(admin, 'account'))).toEqual({
      code: 'storefront.page-locked',
    });
    expect(await errorOf(publish(admin, 'offers'))).toEqual({
      code: 'storefront.nothing-to-publish',
    });
  });

  it('creates a landing page from a template, publishes it and serves it inside its live window', async () => {
    const created = await value<PageDetailView>(
      run(CreateStorefrontPage, editor, { ...newPage, endsAt: '2026-10-20T00:00:00Z' }),
    );
    expect(created.status).toBe('draft');
    expect(created.draft.placements.hero!.map((p) => p.module)).toEqual(['banner']);
    expect(await errorOf(landing('eid-specials'))).toEqual({
      code: 'storefront.page-not-found',
    });
    expect(await errorOf(run(CreateStorefrontPage, editor, newPage))).toEqual({
      code: 'storefront.slug-taken',
    });

    await value(publish(admin, created.id!));
    const live = await value<{ kind: string; page: { title: string } }>(landing('eid-specials'));
    expect(live).toMatchObject({ kind: 'page', page: { title: 'Eid specials' } });

    clock.set(Temporal.Instant.from('2026-10-21T00:00:00Z'));
    expect(await errorOf(landing('eid-specials'))).toEqual({
      code: 'storefront.page-not-found',
    });
    clock.set(T0);
  });

  it('names the placements served now: only a published, live page, only its switched-on modules', async () => {
    const served = async (pageId: unknown) =>
      [...(await value<ReadonlySet<string>>(run(ViewServedPlacements, buyer, { pageId })))].sort();
    const created = await value<PageDetailView>(
      run(CreateStorefrontPage, editor, { ...newPage, endsAt: '2026-10-20T00:00:00Z' }),
    );
    const all = Object.values(created.draft.placements).flatMap((list) => list.map((p) => p.id));
    expect(all.length).toBeGreaterThan(2);

    // A draft is not served: nothing, as for an id no page has.
    expect(await served(created.id)).toEqual([]);
    expect(await served(id<'StorefrontPage'>(0xdead))).toEqual([]);

    const off = created.draft.placements.main![0]!.id;
    await value(
      run(UpdateStorefrontModule, editor, {
        page: created.id,
        slot: 'main',
        placementId: off,
        body: { enabled: false },
      }),
    );
    await value(publish(admin, created.id!));
    expect(await served(created.id)).toEqual(all.filter((placement) => placement !== off).sort());

    // Past the live window the page, and so its placements, are no longer served.
    clock.set(Temporal.Instant.from('2026-10-21T00:00:00Z'));
    expect(await served(created.id)).toEqual([]);
    clock.set(T0);
  });

  it('keeps an old slug sending buyers on, and an archived page sends them where the admin chose', async () => {
    const created = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
    await value(publish(admin, created.id!));
    const edited = await value<PageDetailView>(
      run(UpdateStorefrontPageSettings, editor, {
        page: created.id,
        body: { title: 'Eid', slug: 'eid-2026' },
      }),
    );
    // An editor's settings wait in the draft: buyers see them only once an admin publishes it.
    expect(edited.draft.settings).toMatchObject({
      kind: 'dynamic',
      title: 'Eid',
      slug: 'eid-2026',
    });
    expect(edited).toMatchObject({ title: 'Eid specials', slug: 'eid-specials' });
    expect(await value(landing('eid-specials'))).toMatchObject({
      kind: 'page',
      page: { title: 'Eid specials' },
    });
    expect(await errorOf(landing('eid-2026'))).toEqual({ code: 'storefront.page-not-found' });
    await value(publish(admin, created.id!));
    expect(await value(landing('eid-2026'))).toMatchObject({ page: { title: 'Eid' } });
    expect(await value(landing('eid-specials'))).toEqual({
      kind: 'redirect',
      to: '/l/eid-2026',
    });
    const other = await errorOf(
      run(CreateStorefrontPage, editor, { ...newPage, slug: 'eid-specials' }),
    );
    expect(other).toEqual({ code: 'storefront.slug-taken' });

    expect(
      await errorOf(run(ArchiveStorefrontPage, editor, { page: created.id, body: {} })),
    ).toEqual({ code: 'access.denied' });
    // No redirect loop: a landing page never sends buyers to itself.
    expect(
      await errorOf(
        run(ArchiveStorefrontPage, admin, {
          page: created.id,
          body: { redirectTo: '/l/eid-2026' },
        }),
      ),
    ).toEqual({ code: 'validation.failed', fields: [{ path: 'redirectTo', code: 'not-live' }] });
    await value(
      run(ArchiveStorefrontPage, admin, {
        page: created.id,
        body: { redirectTo: '/offers' },
      }),
    );
    expect(await value(landing('eid-2026'))).toEqual({ kind: 'redirect', to: '/offers' });
    expect(await value(landing('eid-specials'))).toEqual({
      kind: 'redirect',
      to: '/offers',
    });
    expect(
      await errorOf(
        run(AddStorefrontModule, editor, { page: created.id, slot: 'main', body: shelf }),
      ),
    ).toEqual({ code: 'storefront.page-archived' });
  });

  describe('delete of a page that was never published', () => {
    const remove = (context: CallContext, page: unknown) =>
      run(DeleteStorefrontPage, context, { page });

    it('deletes the page and its draft for good, audited, and frees its address', async () => {
      const created = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
      await value(remove(admin, created.id));
      expect(pages.locked).toContain(created.id);
      expect(pages.pages.size).toBe(0);
      expect(pages.versionRows.size).toBe(0);
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'storefront.page.delete',
        targetId: created.id,
        before: { template: newPage.templateKey, archived: false },
      });
      expect(await errorOf(run(ViewStorefrontPage, admin, { page: created.id }))).toEqual({
        code: 'storefront.page-not-found',
      });
      // A second press, or an edit that waited for it, finds no page.
      expect(await errorOf(remove(admin, created.id))).toEqual({
        code: 'storefront.page-not-found',
      });
      const again = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
      expect(again.slug).toBe(created.slug);
    });

    it('deletes an archived page only when it was never published', async () => {
      const created = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
      await value(run(ArchiveStorefrontPage, admin, { page: created.id, body: {} }));
      await value(remove(admin, created.id));
      expect(audit.entries.at(-1)).toMatchObject({ before: { archived: true } });

      const published = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
      await value(publish(admin, published.id!));
      await value(run(ArchiveStorefrontPage, admin, { page: published.id, body: {} }));
      expect(await errorOf(remove(admin, published.id))).toEqual({
        code: 'storefront.page-published',
      });
    });

    it('refuses a published page, a system page, an unknown one and an editor', async () => {
      const created = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
      expect(await errorOf(remove(editor, created.id))).toEqual({ code: 'access.denied' });
      await value(publish(admin, created.id!));
      const before = audit.entries.length;
      expect(await errorOf(remove(admin, created.id))).toEqual({
        code: 'storefront.page-published',
      });
      // A system page is refused by its key and by its row's id, published or not.
      const about = await value<PageDetailView>(
        run(UpdateStorefrontPageSettings, editor, { page: 'offers', body: { title: 'Offers' } }),
      );
      const audited = audit.entries.length;
      expect(await errorOf(remove(admin, 'offers'))).toEqual({ code: 'storefront.page-locked' });
      expect(await errorOf(remove(admin, about.id))).toEqual({ code: 'storefront.page-locked' });
      expect(await errorOf(remove(admin, id(0xdead)))).toEqual({
        code: 'storefront.page-not-found',
      });
      expect(await errorOf(remove(admin, 'nope'))).toEqual({ code: 'storefront.page-not-found' });
      expect(audited).toBeGreaterThan(before);
      expect(audit.entries).toHaveLength(audited);
      expect(pages.pages.has(created.id!)).toBe(true);
    });
  });

  it('restores an earlier version into the draft without changing what buyers see', async () => {
    await value(
      run(AddStorefrontModule, editor, {
        page: 'offers',
        slot: 'top',
        body: { module: 'banner', config: { title: 'One', image: { ref: 'a', alt: 'A' } } },
      }),
    );
    const first = await value<PageDetailView>(publish(admin, 'offers'));
    const v1 = first.versions.find((v) => v.state === 'published')!;
    const banner = first.draft.placements.top![0]!.id;
    await value(
      run(RemoveStorefrontModule, editor, {
        page: 'offers',
        slot: 'top',
        placementId: banner,
      }),
    );
    await value(publish(admin, 'offers'));
    const restored = await value<PageDetailView>(
      run(RestoreStorefrontPageVersion, editor, { page: 'offers', versionId: v1.id }),
    );
    expect(restored.draft.placements.top).toHaveLength(1);
    expect(
      (await published('offers')).page.slots.find((s) => s.key === 'top')!.modules,
    ).toHaveLength(0);
  });

  it('names versions, lists what each changed, and restores the settings a version held', async () => {
    const created = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
    const first = await value<PageDetailView>(publish(admin, created.id!));
    const v1 = first.versions.find((v) => v.state === 'published')!;
    expect(v1.baseline).toBe(true);
    expect(v1.by).toBeNull();
    expect(v1.byAccountId).toBe(ADMIN);

    await value(
      run(UpdateStorefrontPageSettings, editor, {
        page: created.id,
        body: { title: 'Eid', slug: 'eid-2026' },
      }),
    );
    const second = await value<PageDetailView>(publish(admin, created.id!));
    const v2 = second.versions.find((v) => v.state === 'published')!;
    expect(v2.hasSettings).toBe(true);
    expect(v2.baseline).toBe(false);
    expect(v2.changes.lines).toEqual([
      expect.objectContaining({ kind: 'settings-changed', fields: ['slug', 'title'] }),
    ]);

    // A name is trimmed, may be cleared, and is bounded.
    const name = (versionId: string, value_: unknown) =>
      run(NameStorefrontPageVersion, editor, { page: created.id, versionId, name: value_ });
    const named = await value<PageDetailView>(name(v1.id, '  Spring   sale '));
    expect(named.versions.find((v) => v.id === v1.id)!.name).toBe('Spring sale');
    expect(await errorOf(name(v1.id, 'x'.repeat(81)))).toMatchObject({
      code: 'validation.failed',
      fields: [{ path: 'name', code: 'length' }],
    });
    expect(await errorOf(name(v1.id, 'a\u0007b'))).toMatchObject({ code: 'validation.failed' });
    expect(await errorOf(name(v1.id, 5))).toMatchObject({ code: 'validation.failed' });
    expect(await errorOf(name(id(0xbeef), 'x'))).toEqual({ code: 'storefront.version-not-found' });
    const cleared = await value<PageDetailView>(name(v1.id, null));
    expect(cleared.versions.find((v) => v.id === v1.id)!.name).toBeNull();

    // Restoring the first version brings back its modules only, or its settings too.
    const restore = (versionId: string, scope?: unknown) =>
      run(RestoreStorefrontPageVersion, editor, { page: created.id, versionId, scope });
    expect(await errorOf(restore(v1.id, 'everything'))).toMatchObject({
      code: 'validation.failed',
    });
    // The first version held no page settings: restoring them is refused.
    expect(await errorOf(restore(v1.id, 'content-and-settings'))).toMatchObject({
      code: 'validation.failed',
      fields: [{ path: 'scope', code: 'no-settings' }],
    });
    const content = await value<PageDetailView>(restore(v1.id, 'content'));
    expect(content.draft.settings).toBeNull();
    const both = await value<PageDetailView>(restore(v2.id, 'content-and-settings'));
    expect(both.draft.settings).toMatchObject({ title: 'Eid', slug: 'eid-2026' });
  });

  it('discards a draft back to the published version, and refuses when there is nothing to go back to', async () => {
    const created = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
    const discard = (layoutRevision?: unknown) =>
      run(DiscardStorefrontPageDraft, editor, { page: created.id, layoutRevision });
    // Never published: nothing to return to.
    expect(await errorOf(discard())).toEqual({ code: 'storefront.nothing-to-discard' });
    await value(publish(admin, created.id!));
    // Published, no draft yet.
    expect(await errorOf(discard())).toEqual({ code: 'storefront.nothing-to-discard' });

    const edited = await value<PageDetailView>(
      run(AddStorefrontModule, editor, {
        page: created.id,
        slot: 'main',
        body: shelf,
      }),
    );
    const before = edited.draft.placements.main!.length;
    await value(
      run(UpdateStorefrontPageSettings, editor, {
        page: created.id,
        body: { title: 'Eid', slug: 'eid-specials' },
      }),
    );
    expect(await errorOf(discard(edited.draft.layoutRevision - 1))).toEqual({
      code: 'storefront.layout-changed',
    });
    const back = await value<PageDetailView>(discard());
    // The page is as published, with no draft; the dropped draft's numbers stay used.
    expect(back.hasDraft).toBe(false);
    expect(back.draft.versionNo).toBeNull();
    expect(back.draft.placements.main!.length).toBe(before - 1);
    expect(back.draft.settings).toBeNull();
    expect(back.draft.layoutRevision).toBeGreaterThan(edited.draft.layoutRevision);
    expect(back.versions.map((v) => v.state)).toEqual(['published']);
    expect(await errorOf(discard())).toEqual({ code: 'storefront.nothing-to-discard' });
    // What buyers see never moved, and the next change starts a new draft above the dropped one.
    expect(back.title).toBe('Eid specials');
    const next = await value<PageDetailView>(
      run(AddStorefrontModule, editor, { page: created.id, slot: 'main', body: shelf }),
    );
    expect(next.draft.versionNo).toBe(edited.draft.versionNo! + 1);
    expect(next.draft.layoutRevision).toBeGreaterThan(edited.draft.layoutRevision);
  });

  it('keeps the older navigation page out of the page routes and of buyers', async () => {
    // Its versions stay only to convert a site menu that has none of its own (site-menu-flow).
    expect(
      await errorOf(
        run(PublishStorefrontPage, admin, {
          page: 'navigation',
          body: { versionNo: 1, updatedAt: T0.toString() },
        }),
      ),
    ).toEqual({
      code: 'storefront.page-not-found',
    });
    expect(
      await errorOf(
        run(AddStorefrontModule, editor, {
          page: 'navigation',
          slot: 'rail',
          body: { module: 'nav-link', config: {} },
        }),
      ),
    ).toEqual({ code: 'storefront.page-not-found' });
    expect(await errorOf(run(ViewPublishedStorefrontPage, buyer, { key: 'navigation' }))).toEqual({
      code: 'storefront.page-not-found',
    });
  });

  it('publishes only the draft the publisher reviewed', async () => {
    await value(run(AddStorefrontModule, editor, { page: 'home', slot: 'main', body: shelf }));
    const seen = await reviewed('home');
    clock.set(T0.add({ minutes: 1 }));
    await value(run(AddStorefrontModule, editor, { page: 'home', slot: 'main', body: shelf }));
    expect(await errorOf(run(PublishStorefrontPage, admin, { page: 'home', body: seen }))).toEqual({
      code: 'storefront.draft-changed',
    });
    expect(
      await errorOf(run(PublishStorefrontPage, admin, { page: 'home', body: { versionNo: 1 } })),
    ).toEqual({ code: 'validation.failed', fields: [{ path: 'updatedAt', code: 'required' }] });
    expect((await published('home')).page.versionNo).toBeNull();
    await value(publish(admin, 'home'));
    expect((await published('home')).page.versionNo).toBe(1);
    clock.set(T0);
  });

  it("keeps a live page's window until an admin publishes the change, and an old slug only leads to a live page", async () => {
    const created = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
    await value(publish(admin, created.id!));
    await value(
      run(UpdateStorefrontPageSettings, editor, {
        page: created.id,
        body: { title: 'Eid', slug: 'eid-2026', endsAt: '2026-10-18T00:00:00Z' },
      }),
    );
    clock.set(Temporal.Instant.from('2026-10-19T00:00:00Z'));
    // Unpublished, the window the editor set does not end the page.
    expect(await value(landing('eid-specials'))).toMatchObject({ kind: 'page' });
    clock.set(T0);
    await value(publish(admin, created.id!));
    clock.set(Temporal.Instant.from('2026-10-19T00:00:00Z'));
    expect(await errorOf(landing('eid-2026'))).toEqual({ code: 'storefront.page-not-found' });
    expect(await errorOf(landing('eid-specials'))).toEqual({ code: 'storefront.page-not-found' });
    clock.set(T0);
  });

  it('refuses a seller actor and leaves buyers no write', async () => {
    const seller = actor(id<'Account'>(0x5e), 'seller');
    expect(await errorOf(run(ListStorefrontPages, seller, {}))).toMatchObject({
      code: 'access.denied',
    });
    expect(await errorOf(run(CreateStorefrontPage, buyer, newPage))).toMatchObject({
      code: 'access.unauthenticated',
    });
  });
  describe('showcases on pages (design v5, section 8)', () => {
    const memory = () => deps.showcases as InMemoryShowcases;
    const showcaseIn = async (
      target: MarketContext,
      n: number,
      content: 'product' | 'brand' | 'category' = 'product',
      state: 'draft' | 'live' | 'archived' = 'live',
    ) => {
      const showcaseId = id<'StorefrontShowcase'>(0x5c00 + n);
      await memory().insertShowcase(target, {
        id: showcaseId,
        content,
        internalName: `Showcase ${n}`,
        state,
        startsAt: null,
        endsAt: null,
        recurrence: null,
        liveVersionId: null,
        draftVersionId: null,
        stateCounter: 0,
        rowVersion: 1,
        publishedAt: null,
        createdAt: T0,
        updatedAt: T0,
      });
      return showcaseId;
    };
    const showcaseModule = (showcaseId: string) => ({
      module: 'showcase',
      config: { showcaseId },
    });
    const addTo = (slot: string, showcaseId: string, page = 'home') =>
      run(AddStorefrontModule, editor, { page, slot, body: showcaseModule(showcaseId) });

    it('keeps the placement rows of the draft and published versions in step with the page', async () => {
      const first = await showcaseIn(market, 1);
      await value(addTo('main', first));
      expect(memory().placements).toEqual([
        expect.objectContaining({ showcaseId: first, versionState: 'draft', slotKey: 'main' }),
      ]);
      expect(await memory().isOnPublishedPage(market, first)).toBe(false);
      await value(publish(admin, 'home'));
      expect(memory().placements.map((p) => p.versionState)).toEqual(['published']);
      expect(await memory().isOnPublishedPage(market, first)).toBe(true);
      // The next draft starts from the published version: both hold it.
      const second = await showcaseIn(market, 2);
      await value(addTo('main', second));
      expect(
        memory()
          .placements.map((p) => `${p.versionState}:${p.showcaseId === first ? 1 : 2}`)
          .sort(),
      ).toEqual(['draft:1', 'draft:2', 'published:1']);
    });

    it('refuses a showcase that is missing, of another Market or archived', async () => {
      const otherMarket = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
      const foreign = await showcaseIn(otherMarket, 3);
      const archived = await showcaseIn(market, 4, 'product', 'archived');
      for (const [showcaseId, problem] of [
        [id<'StorefrontShowcase'>(0x5cff), 'not-found'],
        [foreign, 'not-found'],
        [archived, 'archived'],
      ] as const) {
        const refused = (await errorOf(addTo('main', showcaseId))) as {
          code: string;
          fields: { path: string; code: string }[];
        };
        expect(refused.code).toBe('validation.failed');
        expect(refused.fields.map((field) => field.code)).toEqual([problem]);
        expect(refused.fields[0]!.path).toMatch(/^slots\.main\[\d+\]\.config\.showcaseId$/);
      }
      expect(memory().placements).toEqual([]);
    });

    it('puts only a category showcase in place of the home category strip', async () => {
      const brands = await showcaseIn(market, 5, 'brand');
      const categories = await showcaseIn(market, 6, 'category');
      // The first change makes the draft (and its placement ids) from the template's defaults.
      const home = await value<PageDetailView>(
        run(AddStorefrontModule, editor, { page: 'home', slot: 'main', body: shelf }),
      );
      const strip = home.draft.placements.categories![0]!;
      await value(
        run(RemoveStorefrontModule, editor, {
          page: 'home',
          slot: 'categories',
          placementId: strip.id,
        }),
      );
      expect(await errorOf(addTo('categories', brands))).toEqual({
        code: 'validation.failed',
        fields: [
          { path: 'slots.categories[0].config.showcaseId', code: 'needs-category-showcase' },
        ],
      });
      await value(addTo('categories', categories));
      expect(memory().placements).toEqual([
        expect.objectContaining({ showcaseId: categories, slotKey: 'categories' }),
      ]);
    });

    it('places a showcase with a source related to the open product only on the product page', async () => {
      // Related products design v2, section 7: "similar", "same brand", "same seller" and "bought
      // together" need the product a buyer has open, as a source or as a fallback.
      const related = async (
        n: number,
        config: Record<string, unknown>,
        state: 'draft' | 'live',
      ) => {
        const showcaseId = await showcaseIn(market, n);
        const versionId = id<'StorefrontShowcaseVersion'>(0x5d00 + n);
        const stored = { ...storedConfig(defaultConfig('product')), ...config };
        await memory().insertVersion(
          market,
          {
            id: versionId,
            showcaseId,
            versionNo: 1,
            content: 'product',
            layout: 'carousel',
            sourceKind: (stored.source as { kind: SourceKind }).kind,
            config: stored,
            items: { chosen: [], pinned: [], excluded: [] },
          },
          { at: T0, by: ADMIN },
        );
        await memory().updateShowcase(
          market,
          showcaseId,
          state === 'draft' ? { draftVersionId: versionId } : { liveVersionId: versionId },
          { at: T0, by: ADMIN },
        );
        return showcaseId;
      };
      const similar = await related(0x30, { source: { kind: 'similar' } }, 'draft');
      const fallsBack = await related(
        0x31,
        { fallback: { source: { kind: 'same-seller' }, title: null } },
        'live',
      );
      for (const showcaseId of [similar, fallsBack]) {
        const refused = (await errorOf(addTo('main', showcaseId))) as {
          code: string;
          fields: { path: string; code: string }[];
        };
        expect(refused.code).toBe('validation.failed');
        expect(refused.fields.map((field) => field.code)).toEqual(['needs-product-page']);
        expect(refused.fields[0]!.path).toMatch(/^slots\.main\[\d+\]\.config\.showcaseId$/);
      }
      expect(memory().placements).toEqual([]);
      // On the product page: the new slot before the reviews (one showcase) and the old one below.
      await value(addTo('after-details', similar, 'product'));
      await value(addTo('below', fallsBack, 'product'));
      expect(
        memory()
          .placements.map((p) => p.slotKey)
          .sort(),
      ).toEqual(['after-details', 'below']);
      const plain = await showcaseIn(market, 0x32);
      // One showcase only before the reviews.
      expect(await errorOf(addTo('after-details', plain, 'product'))).toEqual({
        code: 'storefront.slot-full',
      });
      await value(publish(admin, 'product'));
      expect(memory().placements.filter((p) => p.versionState === 'published')).toHaveLength(2);
    });

    it('holds at most 8 showcases on one page', async () => {
      for (let n = 0; n < 8; n += 1) await value(addTo('main', await showcaseIn(market, 0x10 + n)));
      expect(await errorOf(addTo('main', await showcaseIn(market, 0x20)))).toEqual({
        code: 'storefront.page-showcases-full',
      });
      expect(memory().placements).toHaveLength(8);
    });

    it('will not publish a page whose draft holds a showcase archived since', async () => {
      const showcaseId = await showcaseIn(market, 7);
      await value(addTo('main', showcaseId));
      await memory().updateShowcase(
        market,
        showcaseId,
        { state: 'archived' },
        { at: T0, by: ADMIN },
      );
      const refused = await publish(admin, 'home');
      const error = (refused.ok ? null : refused.error) as {
        code: string;
        fields: { code: string }[];
      } | null;
      expect(error?.code).toBe('validation.failed');
      expect(error?.fields.map((field) => field.code)).toContain('archived');
      // Other edits of the page still go through: a draft change checks only what it touches.
      await value(run(AddStorefrontModule, editor, { page: 'home', slot: 'main', body: shelf }));
    });

    describe('published together with its draft showcases (page editor 1.2)', () => {
      const publisher = actor(PUBLISHER);
      beforeEach(() => {
        deps = {
          ...deps,
          claimTerms: {
            find: (_context: CallContext, texts: readonly string[]) => {
              return Promise.resolve(ok(texts.map((text) => /qorvane/iu.test(text))));
            },
          },
        };
      });
      const draftShowcase = (name: string) =>
        value<ShowcaseDetailView>(
          run(CreateStorefrontShowcase, publisher, { internalName: name, content: 'product' }),
        );
      const tick = (showcase: ShowcaseDetailView) => ({
        id: showcase.id,
        versionId: showcase.draft!.id,
        updatedAt: showcase.draft!.updatedAt.toString(),
      });
      const publishWith = async (
        context: CallContext,
        page: string,
        ticked: readonly Record<string, unknown>[],
      ) =>
        run(PublishStorefrontPageWithShowcases, context, {
          page,
          body: { ...(await reviewed(page)), showcases: ticked },
        });
      const stateOf = async (showcaseId: string) =>
        (await memory().findShowcase(market, showcaseId as Id<'StorefrontShowcase'>))!;

      it('publishes the page and every ticked draft showcase, each audited once', async () => {
        const first = await draftShowcase('Iftar favourites');
        const second = await draftShowcase('Eid gifts');
        await value(addTo('main', first.id));
        await value(addTo('main', second.id));
        audit.entries.length = 0;
        const page = await value<PageDetailView>(publishWith(publisher, 'home', [tick(first)]));
        expect(page.publishedVersionNo).not.toBeNull();
        expect(page.hasDraft).toBe(false);
        expect(await stateOf(first.id)).toMatchObject({ state: 'live', draftVersionId: null });
        // The unticked one stays a draft: the page shows it, buyers see nothing there yet.
        expect(await stateOf(second.id)).toMatchObject({ state: 'draft' });
        expect(audit.entries.map((entry) => entry.action)).toEqual([
          'storefront.page.publish',
          'storefront.showcase.publish',
        ]);
      });

      it('schedules the page with its ticked draft showcases; the worker publishes both', async () => {
        const zone = 'Australia/Brisbane';
        const schedules = new InMemoryPageSchedules();
        deps = { ...deps, schedules, zones: { zoneOf: () => zone } };
        const first = await draftShowcase('Iftar favourites');
        await value(addTo('main', first.id));
        const at = T0.add({ hours: 1 });
        const localAt = at
          .toZonedDateTimeISO(zone)
          .toPlainDateTime()
          .toString({ smallestUnit: 'minute' });
        expect(
          await errorOf(
            run(ScheduleStorefrontPageWithShowcases, admin, {
              page: 'home',
              body: { ...(await reviewed('home')), publishAt: localAt, showcases: [tick(first)] },
            }),
          ),
        ).toEqual({ code: 'access.denied' });
        await value(
          run(ScheduleStorefrontPageWithShowcases, publisher, {
            page: 'home',
            body: { ...(await reviewed('home')), publishAt: localAt, showcases: [tick(first)] },
          }),
        );
        expect(await stateOf(first.id)).toMatchObject({ state: 'draft' });
        clock.set(at);
        await value(run(RunStorefrontPageSchedules, testCallContext(market, 'system'), {}));
        clock.set(T0);
        expect(await stateOf(first.id)).toMatchObject({ state: 'live', draftVersionId: null });
        expect(
          (await value<PageDetailView>(run(ViewStorefrontPage, admin, { page: 'home' }))).hasDraft,
        ).toBe(false);
      });

      it('needs both publish keys: a page publisher alone is refused', async () => {
        const first = await draftShowcase('Iftar favourites');
        await value(addTo('main', first.id));
        expect(await errorOf(publishWith(admin, 'home', [tick(first)]))).toEqual({
          code: 'access.denied',
        });
        expect(await stateOf(first.id)).toMatchObject({ state: 'draft' });
      });

      it('names the showcase that refused, and publishes nothing of the showcases', async () => {
        const first = await draftShowcase('Iftar favourites');
        const claimed = await draftShowcase('Qorvane picks');
        const titled = await value<ShowcaseDetailView>(
          run(UpdateStorefrontShowcaseDraft, publisher, {
            showcase: claimed.id,
            body: {
              config: { ...storedConfig(defaultConfig('product')), title: 'Qorvane certified' },
            },
          }),
        );
        await value(addTo('main', first.id));
        await value(addTo('main', claimed.id));
        const refused = (await errorOf(
          publishWith(publisher, 'home', [tick(first), tick(titled)]),
        )) as { code: string; showcase: { id: string; name: string; code: string } };
        expect(refused.code).toBe('storefront.page-showcase-refused');
        expect(refused.showcase).toMatchObject({
          id: claimed.id,
          name: 'Qorvane picks',
          code: 'storefront.showcase-checks-failed',
        });
        // The unit is rolled back by the real unit of work (test/storefront-publish-with-showcases.db-spec.ts);
        // here the refusal comes before anything of the failing showcase changed.
        expect(await stateOf(claimed.id)).toMatchObject({ state: 'draft' });
      });

      it('refuses a showcase the page does not show', async () => {
        const first = await draftShowcase('Iftar favourites');
        const elsewhere = await draftShowcase('Not on this page');
        await value(addTo('main', first.id));
        expect(await errorOf(publishWith(publisher, 'home', [tick(elsewhere)]))).toMatchObject({
          code: 'storefront.page-showcase-refused',
          showcase: { id: elsewhere.id, code: 'storefront.showcase-not-found' },
        });
        expect(await stateOf(elsewhere.id)).toMatchObject({ state: 'draft' });
      });

      it('refuses a showcase draft saved after the one reviewed', async () => {
        const first = await draftShowcase('Iftar favourites');
        await value(addTo('main', first.id));
        expect(
          await errorOf(
            publishWith(publisher, 'home', [{ ...tick(first), updatedAt: '2026-01-01T00:00:00Z' }]),
          ),
        ).toMatchObject({
          code: 'storefront.page-showcase-refused',
          showcase: {
            id: first.id,
            name: 'Iftar favourites',
            code: 'storefront.showcase-draft-changed',
          },
        });
      });

      it('keeps the legal page rules: the second admin and the fresh code', async () => {
        const first = await draftShowcase('Iftar favourites');
        const text = {
          module: 'text-block',
          config: { blocks: [{ type: 'paragraph', spans: [{ text: 'Privacy.' }] }] },
        };
        await value(
          run(AddStorefrontModule, publisher, { page: 'privacy', slot: 'body', body: text }),
        );
        // The publisher changed this legal draft: refused before any showcase is looked at.
        expect(await errorOf(publishWith(publisher, 'privacy', [tick(first)]))).toEqual({
          code: 'storefront.page-own-draft',
        });
        expect(await stateOf(first.id)).toMatchObject({ state: 'draft' });
        expect(spent).toEqual([]);
      });

      it('refuses an unknown field inside a showcase tick', async () => {
        const first = await draftShowcase('Iftar favourites');
        await value(addTo('main', first.id));
        expect(
          await errorOf(publishWith(publisher, 'home', [{ ...tick(first), state: 'live' }])),
        ).toEqual({
          code: 'validation.failed',
          fields: [{ path: 'showcases.0.state', code: 'unknown-field' }],
        });
      });

      it('checks the body: at least one showcase, no repeats, at most 8, reviewed drafts only', async () => {
        const first = await draftShowcase('Iftar favourites');
        await value(addTo('main', first.id));
        const fieldsOf = async (ticked: readonly Record<string, unknown>[]) =>
          (
            (await errorOf(publishWith(publisher, 'home', ticked))) as {
              fields: { path: string; code: string }[];
            }
          ).fields;
        expect(await fieldsOf([])).toEqual([{ path: 'showcases', code: 'empty' }]);
        expect(await fieldsOf([tick(first), tick(first)])).toEqual([
          { path: 'showcases.1.id', code: 'duplicate' },
        ]);
        expect(await fieldsOf(Array.from({ length: 9 }, () => tick(first)))).toEqual([
          { path: 'showcases', code: 'too-many' },
        ]);
        expect(await fieldsOf([{ id: first.id }])).toEqual([
          { path: 'showcases.0.versionId', code: 'format' },
          { path: 'showcases.0.updatedAt', code: 'format' },
        ]);
        expect(await fieldsOf([{ ...tick(first), extra: 1 }])).toEqual([
          { path: 'showcases.0.extra', code: 'unknown-field' },
        ]);
      });
    });

    it('drops the rows of an archived page, so its showcases can be archived', async () => {
      const created = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
      const pageId = created.id!;
      const showcaseId = await showcaseIn(market, 8);
      await value(addTo('main', showcaseId, pageId));
      await value(publish(admin, pageId));
      expect(await memory().isOnPublishedPage(market, showcaseId)).toBe(true);
      await value(
        run(ArchiveStorefrontPage, admin, { page: pageId, body: { redirectTo: '/offers' } }),
      );
      expect(memory().placements).toEqual([]);
    });
  });

  describe('scheduled publish with automatic return (page editor PR 4.1)', () => {
    // Two zones with daylight saving, one per Market fixture, so the local-time rules run in both.
    const zone = code === 'AU' ? 'Australia/Sydney' : 'America/New_York';
    /** A clock change of each zone after T0: a skipped hour and a repeated one, in local time. */
    const gap = code === 'AU' ? '2027-10-03T02:30' : '2027-03-14T02:30';
    const fold = code === 'AU' ? '2027-04-04T02:30' : '2026-11-01T01:30';
    const system = testCallContext(market, 'system');
    const local = (instant: Temporal.Instant) =>
      instant.toZonedDateTimeISO(zone).toPlainDateTime().toString({ smallestUnit: 'minute' });
    let schedules: InMemoryPageSchedules;
    beforeEach(() => {
      schedules = new InMemoryPageSchedules();
      deps = { ...deps, schedules, zones: { zoneOf: () => zone } };
    });
    const schedule = async (
      context: CallContext,
      page: string,
      times: Readonly<Record<string, unknown>>,
    ) =>
      run(ScheduleStorefrontPage, context, { page, body: { ...(await reviewed(page)), ...times } });
    const detail = (page: string) =>
      value<PageDetailView>(run(ViewStorefrontPage, admin, { page }));
    const runWorker = () =>
      value<{ published: number; returned: number; skipped: number; failed: number }>(
        run(RunStorefrontPageSchedules, system, {}),
      );
    const alerts = () =>
      outbox.appended
        .filter((event) => event.type === 'storefront.page-schedule-alert.v1')
        .map((event) => (event.payload as { alert: string }).alert);
    /** A landing page with one published version, and a changed draft on top. */
    const livePage = async () => {
      const created = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
      const pageId = created.id!;
      await value(run(AddStorefrontModule, editor, { page: pageId, slot: 'main', body: shelf }));
      await value(publish(admin, pageId));
      clock.set(T0.add({ seconds: 1 }));
      await value(run(AddStorefrontModule, editor, { page: pageId, slot: 'main', body: shelf }));
      clock.set(T0);
      return pageId;
    };
    const liveModules = async (pageId: string) =>
      (await detail(pageId)).published?.placements.main?.length ?? 0;
    afterEach(() => clock.set(T0));

    it('publishes the frozen draft at its time and puts the earlier version back at the return', async () => {
      const pageId = await livePage();
      const at = T0.add({ hours: 2 });
      const back = T0.add({ hours: 5 });
      const scheduled = await value<PageDetailView>(
        schedule(admin, pageId, { publishAt: local(at), revertAt: local(back) }),
      );
      expect(scheduled.schedule).toMatchObject({
        state: 'scheduled',
        timeZone: zone,
        publishAtLocal: local(at),
        revertAtLocal: local(back),
        draftChangedSince: false,
      });
      expect(scheduled.schedule!.publishAt.equals(at)).toBe(true);
      expect(audit.entries.at(-1)?.action).toBe('storefront.page.schedule');
      // A change of the draft after scheduling is not part of what goes live.
      clock.set(T0.add({ minutes: 10 }));
      await value(run(AddStorefrontModule, editor, { page: pageId, slot: 'main', body: shelf }));
      expect((await detail(pageId)).schedule?.draftChangedSince).toBe(true);

      clock.set(at.subtract({ seconds: 1 }));
      expect(await runWorker()).toEqual({ published: 0, returned: 0, skipped: 0, failed: 0 });
      expect(await liveModules(pageId)).toBe(3);

      clock.set(at.add({ minutes: 1 }));
      expect(await runWorker()).toMatchObject({ published: 1 });
      expect(await liveModules(pageId)).toBe(4);
      const afterPublish = await detail(pageId);
      expect(afterPublish.schedule?.state).toBe('live');
      // The changed draft stays a draft; the frozen content went up as a copy.
      expect(afterPublish.draft.placements.main).toHaveLength(5);
      // A second run in the same minute finds nothing due.
      expect(await runWorker()).toEqual({ published: 0, returned: 0, skipped: 0, failed: 0 });

      clock.set(back.add({ minutes: 1 }));
      expect(await runWorker()).toMatchObject({ returned: 1 });
      const after = await detail(pageId);
      expect(after.published?.placements.main).toHaveLength(3);
      expect(after.schedule).toBeNull();
      expect(after.draft.placements.main).toHaveLength(5);
      expect([...schedules.rows.values()][0]).toMatchObject({ state: 'done', outcome: 'reverted' });
      // Each run is audited as the system; published_by stays the admin who scheduled it.
      const runs = audit.entries.filter((entry) => entry.action === 'storefront.page.schedule-run');
      expect(runs).toHaveLength(2);
      expect(alerts()).toEqual([]);
    });

    it('publishes the draft itself when it did not change, with no return', async () => {
      const pageId = await livePage();
      const at = T0.add({ hours: 1 });
      await value(schedule(admin, pageId, { publishAt: local(at) }));
      clock.set(at);
      expect(await runWorker()).toMatchObject({ published: 1 });
      const after = await detail(pageId);
      expect(after.hasDraft).toBe(false);
      expect(after.published?.placements.main).toHaveLength(4);
      expect([...schedules.rows.values()][0]).toMatchObject({
        state: 'done',
        outcome: 'published',
      });
    });

    it('still publishes late, with an alert after 15 minutes, but never after the return time', async () => {
      const first = await livePage();
      await value(schedule(admin, first, { publishAt: local(T0.add({ hours: 1 })) }));
      clock.set(T0.add({ hours: 1, minutes: 16 }));
      expect(await runWorker()).toMatchObject({ published: 1 });
      expect(alerts()).toEqual(['late']);

      clock.set(T0);
      const second = await value<PageDetailView>(
        run(CreateStorefrontPage, editor, { ...newPage, slug: 'ramadan', title: 'Ramadan' }),
      );
      await value(
        run(AddStorefrontModule, editor, { page: second.id!, slot: 'main', body: shelf }),
      );
      await value(publish(admin, second.id!));
      clock.set(T0.add({ seconds: 2 }));
      await value(
        run(AddStorefrontModule, editor, { page: second.id!, slot: 'main', body: shelf }),
      );
      await value(
        schedule(admin, second.id!, {
          publishAt: local(T0.add({ hours: 1 })),
          revertAt: local(T0.add({ hours: 2 })),
        }),
      );
      clock.set(T0.add({ hours: 2, minutes: 1 }));
      expect(await runWorker()).toMatchObject({ failed: 1 });
      expect(await liveModules(second.id!)).toBe(3);
      expect(alerts()).toEqual(['late', 'return-time-passed']);
    });

    it('skips the return when someone published in between, and tells the admins', async () => {
      const pageId = await livePage();
      const at = T0.add({ hours: 1 });
      await value(
        schedule(admin, pageId, { publishAt: local(at), revertAt: local(at.add({ hours: 1 })) }),
      );
      clock.set(at);
      await runWorker();
      await value(run(AddStorefrontModule, editor, { page: pageId, slot: 'main', body: shelf }));
      await value(publish(admin, pageId));
      expect(await liveModules(pageId)).toBe(5);
      clock.set(at.add({ hours: 1 }));
      expect(await runWorker()).toMatchObject({ skipped: 1 });
      expect(await liveModules(pageId)).toBe(5);
      expect(alerts()).toEqual(['revert-skipped']);
    });

    it('records a publish the checks refuse at its time, rolls it back and alerts', async () => {
      const pageId = await livePage();
      const at = T0.add({ hours: 1 });
      const showcaseId = id<'StorefrontShowcase'>(0x5d01);
      const shared = deps.showcases as InMemoryShowcases;
      await shared.insertShowcase(market, {
        id: showcaseId,
        content: 'product',
        internalName: 'Eid gifts',
        state: 'live',
        startsAt: null,
        endsAt: null,
        recurrence: null,
        liveVersionId: null,
        draftVersionId: null,
        stateCounter: 0,
        rowVersion: 1,
        publishedAt: null,
        createdAt: T0,
        updatedAt: T0,
      });
      await value(
        run(AddStorefrontModule, editor, {
          page: pageId,
          slot: 'main',
          body: { module: 'showcase', config: { showcaseId } },
        }),
      );
      await value(schedule(admin, pageId, { publishAt: local(at) }));
      // The worker checks again: a showcase archived after scheduling stops the publish.
      const stored = shared.showcases.get(showcaseId)!;
      shared.showcases.set(showcaseId, { ...stored, state: 'archived' });
      clock.set(at);
      expect(await runWorker()).toMatchObject({ failed: 1 });
      expect(await liveModules(pageId)).toBe(3);
      expect([...schedules.rows.values()][0]).toMatchObject({
        state: 'failed',
        outcome: 'refused',
      });
      expect(alerts()).toEqual(['publish-failed']);
    });

    it('reads the times in the Market zone: a skipped hour is refused, a repeated one is the first', async () => {
      const pageId = await livePage();
      const fieldsOf = async (times: Record<string, unknown>) =>
        ((await errorOf(schedule(admin, pageId, times))) as { fields: unknown[] }).fields;
      expect(await fieldsOf({ publishAt: gap })).toEqual([
        { path: 'publishAt', code: 'not-a-local-time' },
      ]);
      expect(await fieldsOf({ publishAt: '2026-10-17 12:00' })).toEqual([
        { path: 'publishAt', code: 'format' },
      ]);
      expect(await fieldsOf({})).toEqual([{ path: 'publishAt', code: 'required' }]);
      expect(await fieldsOf({ publishAt: local(T0.add({ minutes: 2 })) })).toEqual([
        { path: 'publishAt', code: 'too-soon' },
      ]);
      expect(await fieldsOf({ publishAt: local(T0.add({ hours: 24 * 401 })) })).toEqual([
        { path: 'publishAt', code: 'too-far' },
      ]);
      expect(
        await fieldsOf({
          publishAt: local(T0.add({ hours: 1 })),
          revertAt: local(T0.add({ hours: 1, minutes: 10 })),
        }),
      ).toEqual([{ path: 'revertAt', code: 'before-publish' }]);

      const done = await value<PageDetailView>(schedule(admin, pageId, { publishAt: fold }));
      const plain = Temporal.PlainDateTime.from(fold);
      const earlier = plain.toZonedDateTime(zone, { disambiguation: 'earlier' }).toInstant();
      const later = plain.toZonedDateTime(zone, { disambiguation: 'later' }).toInstant();
      expect(earlier.equals(later)).toBe(false);
      expect(done.schedule!.publishAt.equals(earlier)).toBe(true);
    });

    it('refuses a legal page, a second schedule, a return with nothing live and an editor', async () => {
      await value(
        run(AddStorefrontModule, editor, {
          page: 'terms',
          slot: 'body',
          body: {
            module: 'text-block',
            config: { blocks: [{ type: 'paragraph', spans: [{ text: 'Rules.' }] }] },
          },
        }),
      );
      expect(
        await errorOf(schedule(admin, 'terms', { publishAt: local(T0.add({ hours: 1 })) })),
      ).toEqual({ code: 'storefront.page-legal-not-scheduled' });

      const created = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
      await value(
        run(AddStorefrontModule, editor, { page: created.id!, slot: 'main', body: shelf }),
      );
      expect(
        await errorOf(
          schedule(admin, created.id!, {
            publishAt: local(T0.add({ hours: 1 })),
            revertAt: local(T0.add({ hours: 3 })),
          }),
        ),
      ).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'revertAt', code: 'nothing-to-return-to' }],
      });
      expect(
        await errorOf(schedule(editor, created.id!, { publishAt: local(T0.add({ hours: 1 })) })),
      ).toEqual({ code: 'access.denied' });
      await value(schedule(admin, created.id!, { publishAt: local(T0.add({ hours: 1 })) }));
      expect(
        await errorOf(schedule(admin, created.id!, { publishAt: local(T0.add({ hours: 2 })) })),
      ).toEqual({ code: 'storefront.page-already-scheduled' });
      expect(
        await errorOf(
          schedule(admin, created.id!, {
            publishAt: local(T0.add({ hours: 2 })),
            schedule: 'keep',
          }),
        ),
      ).toMatchObject({ code: 'validation.failed' });
    });

    it('asks a publish now to keep or cancel a waiting schedule', async () => {
      const pageId = await livePage();
      const at = T0.add({ hours: 1 });
      await value(schedule(admin, pageId, { publishAt: local(at) }));
      const body = await reviewed(pageId);
      expect(await errorOf(run(PublishStorefrontPage, admin, { page: pageId, body }))).toEqual({
        code: 'storefront.page-scheduled',
      });
      expect(
        await errorOf(
          run(PublishStorefrontPage, admin, { page: pageId, body: { ...body, schedule: 'maybe' } }),
        ),
      ).toMatchObject({ code: 'validation.failed' });
      await value(
        run(PublishStorefrontPage, admin, { page: pageId, body: { ...body, schedule: 'cancel' } }),
      );
      expect((await detail(pageId)).schedule).toBeNull();
      expect([...schedules.rows.values()][0]!.state).toBe('cancelled');
      clock.set(at);
      expect(await runWorker()).toEqual({ published: 0, returned: 0, skipped: 0, failed: 0 });
    });

    it('keeps a waiting schedule over a publish now when asked to', async () => {
      const pageId = await livePage();
      const at = T0.add({ hours: 1 });
      await value(schedule(admin, pageId, { publishAt: local(at) }));
      await value(
        run(PublishStorefrontPage, admin, {
          page: pageId,
          body: { ...(await reviewed(pageId)), schedule: 'keep' },
        }),
      );
      expect((await detail(pageId)).schedule?.state).toBe('scheduled');
      clock.set(at);
      expect(await runWorker()).toMatchObject({ published: 1 });
    });

    it('cancels a schedule or its return, and an archive cancels it too', async () => {
      const pageId = await livePage();
      const at = T0.add({ hours: 1 });
      const scheduled = await value<PageDetailView>(
        schedule(admin, pageId, { publishAt: local(at), revertAt: local(at.add({ hours: 1 })) }),
      );
      const scheduleId = scheduled.schedule!.id;
      expect(
        await errorOf(
          run(CancelStorefrontPageSchedule, editor, { page: pageId, schedule: scheduleId }),
        ),
      ).toEqual({ code: 'access.denied' });
      expect(
        await errorOf(run(CancelStorefrontPageSchedule, admin, { page: pageId, schedule: 'x' })),
      ).toEqual({ code: 'storefront.schedule-not-found' });
      clock.set(at);
      await runWorker();
      // Live: the cancel stops only the return; the scheduled version stays up.
      await value(run(CancelStorefrontPageSchedule, admin, { page: pageId, schedule: scheduleId }));
      expect(await liveModules(pageId)).toBe(4);
      expect(audit.entries.at(-1)?.action).toBe('storefront.page.schedule-cancel');
      clock.set(at.add({ hours: 2 }));
      expect(await runWorker()).toEqual({ published: 0, returned: 0, skipped: 0, failed: 0 });
      expect(
        await errorOf(
          run(CancelStorefrontPageSchedule, admin, { page: pageId, schedule: scheduleId }),
        ),
      ).toEqual({ code: 'storefront.schedule-not-found' });

      clock.set(T0);
      await value(run(AddStorefrontModule, editor, { page: pageId, slot: 'main', body: shelf }));
      await value(schedule(admin, pageId, { publishAt: local(T0.add({ hours: 3 })) }));
      await value(
        run(ArchiveStorefrontPage, admin, { page: pageId, body: { redirectTo: '/offers' } }),
      );
      expect([...schedules.rows.values()].map((row) => row.state)).toEqual([
        'cancelled',
        'cancelled',
      ]);
    });

    it('refuses to delete a never-published page while its schedule waits', async () => {
      const created = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
      const at = T0.add({ hours: 1 });
      const waiting = await value<PageDetailView>(
        schedule(admin, created.id!, { publishAt: local(at) }),
      );
      expect(await errorOf(run(DeleteStorefrontPage, admin, { page: created.id }))).toEqual({
        code: 'storefront.page-scheduled',
      });
      await value(
        run(CancelStorefrontPageSchedule, admin, {
          page: created.id,
          schedule: waiting.schedule!.id,
        }),
      );
      await value(run(DeleteStorefrontPage, admin, { page: created.id }));
      expect(pages.pages.size).toBe(0);
    });

    it('does nothing for a non-system caller of the worker', async () => {
      expect(await errorOf(run(RunStorefrontPageSchedules, admin, {}))).toEqual({
        code: 'access.denied',
      });
    });
  });

  describe('where a new page starts (page editor PR 3.1)', () => {
    const arrangement = (key: string, extra: Record<string, unknown> = {}) => ({
      startFrom: { kind: 'arrangement', key },
      title: 'Eid gifts',
      slug: 'eid-gifts',
      ...extra,
    });
    const modulesOf = (page: PageDetailView) =>
      Object.values(page.draft.placements).flatMap((list) => list.map((entry) => entry.module));

    it('lists the ready arrangements in the catalogue', async () => {
      const catalogue = await value<{ arrangements: { key: string; templateKey: string }[] }>(
        run(ViewStorefrontCatalogue, editor, {}),
      );
      expect(catalogue.arrangements.map((entry) => entry.key)).toEqual([
        'sale-campaign',
        'season-event',
        'brand-page',
        'information',
      ]);
    });

    it('starts a page from a ready arrangement with its sections, audited with the start', async () => {
      const created = await value<PageDetailView>(
        run(CreateStorefrontPage, editor, arrangement('season-event')),
      );
      expect(created.templateKey).toBe('campaign-landing');
      expect(created.draft.layoutStored).toBe(true);
      expect(created.draft.layout!.main!.map((section) => section.preset)).toEqual([
        'two-thirds-one-third',
        'one',
      ]);
      expect(modulesOf(created)).toEqual(['banner', 'product-shelf', 'banner', 'product-shelf']);
      expect(created.draft.layoutRevision).toBe(1);
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'storefront.page.create',
        after: { start: 'arrangement' },
      });
    });

    it('refuses a template with an arrangement, an unknown arrangement and a stray field', async () => {
      const fields = async (body: unknown) =>
        (
          (await errorOf(run(CreateStorefrontPage, editor, body))) as {
            fields: { path: string; code: string }[];
          }
        ).fields;
      expect(await fields(arrangement('sale-campaign', { templateKey: 'info-page' }))).toEqual([
        { path: 'templateKey', code: 'unknown-field' },
      ]);
      expect(await fields(arrangement('nope'))).toEqual([{ path: 'startFrom.key', code: 'enum' }]);
      expect(
        await fields({
          ...arrangement('sale-campaign'),
          startFrom: { kind: 'arrangement', key: 'sale-campaign', pageId: 'x' },
        }),
      ).toEqual([{ path: 'startFrom.pageId', code: 'unknown-field' }]);
      expect(await fields({ title: 'x', slug: 'x' })).toEqual([
        { path: 'templateKey', code: 'required' },
      ]);
    });

    it('copies a page with new ids, keeping its modules, SEO and link but not its address or window', async () => {
      const source = await value<PageDetailView>(
        run(CreateStorefrontPage, editor, {
          ...arrangement('sale-campaign'),
          slug: 'sale',
          seo: { title: 'Big sale' },
          endsAt: '2026-10-20T00:00:00Z',
        }),
      );
      const copy = await value<PageDetailView>(
        run(CreateStorefrontPage, editor, {
          startFrom: { kind: 'copy', pageId: source.id },
          title: 'Sale copy',
          slug: 'sale-copy',
        }),
      );
      expect(copy.id).not.toBe(source.id);
      expect(copy.templateKey).toBe(source.templateKey);
      expect(modulesOf(copy)).toEqual(modulesOf(source));
      expect(copy.draft.layout!.main!.map((s) => s.background)).toEqual(['none', 'tint']);
      const ids = (page: PageDetailView) =>
        Object.values(page.draft.placements).flatMap((list) => list.map((entry) => entry.id));
      expect(ids(copy).some((placement) => ids(source).includes(placement))).toBe(false);
      expect(copy).toMatchObject({ slug: 'sale-copy', title: 'Sale copy', endsAt: null });
      expect(copy.seo).toEqual({ title: 'Big sale' });
      // The same address is still refused.
      expect(
        await errorOf(
          run(CreateStorefrontPage, editor, {
            startFrom: { kind: 'copy', pageId: source.id },
            title: 'Again',
            slug: 'sale',
          }),
        ),
      ).toEqual({ code: 'storefront.slug-taken' });
    });

    it('copies the published content when the page has no draft of its own, and never a system page', async () => {
      const source = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
      await value(publish(admin, source.id!));
      const copy = await value<PageDetailView>(
        run(CreateStorefrontPage, editor, {
          startFrom: { kind: 'copy', pageId: source.id },
          title: 'Eid copy',
          slug: 'eid-copy',
        }),
      );
      expect(modulesOf(copy)).toEqual(modulesOf(source));
      expect(copy.draft.layoutStored).toBe(false);
      expect(
        await errorOf(
          run(CreateStorefrontPage, editor, {
            startFrom: { kind: 'copy', pageId: id<'StorefrontPage'>(0x999) },
            title: 'x',
            slug: 'x',
          }),
        ),
      ).toEqual({ code: 'storefront.page-not-found' });
    });

    describe('saved layouts', () => {
      it('saves a page as a layout, starts a page from it and deletes it', async () => {
        const source = await value<PageDetailView>(
          run(CreateStorefrontPage, editor, arrangement('brand-page')),
        );
        const saved = await value<{ id: string; moduleCount: number; sectionCount: number }>(
          run(SaveStorefrontPageLayout, admin, { page: source.id, body: { name: 'Brand look' } }),
        );
        expect(saved).toMatchObject({ moduleCount: 3, sectionCount: 2 });
        expect(audit.entries.at(-1)).toMatchObject({ action: 'storefront.page-layout.save' });
        const listed = await value<{ id: string; name: string }[]>(
          run(ListStorefrontPageLayouts, editor, {}),
        );
        expect(listed.map((entry) => entry.name)).toEqual(['Brand look']);

        const made = await value<PageDetailView>(
          run(CreateStorefrontPage, editor, {
            startFrom: { kind: 'saved', layoutId: saved.id },
            title: 'Dates brand',
            slug: 'dates-brand',
          }),
        );
        expect(made.templateKey).toBe('brand-page');
        expect(modulesOf(made)).toEqual(modulesOf(source));
        expect(audit.entries.at(-1)).toMatchObject({ after: { start: 'saved' } });

        await value(run(DeleteStorefrontPageLayout, admin, { id: saved.id }));
        expect(await value<unknown[]>(run(ListStorefrontPageLayouts, editor, {}))).toEqual([]);
        expect(await errorOf(run(DeleteStorefrontPageLayout, admin, { id: saved.id }))).toEqual({
          code: 'storefront.page-layout-not-found',
        });
        expect(
          await errorOf(
            run(CreateStorefrontPage, editor, {
              startFrom: { kind: 'saved', layoutId: saved.id },
              title: 'Again',
              slug: 'again',
            }),
          ),
        ).toEqual({ code: 'storefront.page-layout-not-found' });
      });

      it('needs its own permission, and takes only a name', async () => {
        const source = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
        expect(
          await errorOf(
            run(SaveStorefrontPageLayout, editor, { page: source.id, body: { name: 'x' } }),
          ),
        ).toMatchObject({ code: 'access.denied' });
        expect(
          await errorOf(
            run(DeleteStorefrontPageLayout, editor, { id: id<'StorefrontPageLayout'>(1) }),
          ),
        ).toMatchObject({ code: 'access.denied' });
        expect(
          await errorOf(
            run(SaveStorefrontPageLayout, admin, { page: source.id, body: { name: ' ' } }),
          ),
        ).toMatchObject({ code: 'validation.failed' });
        expect(
          await errorOf(
            run(SaveStorefrontPageLayout, admin, {
              page: source.id,
              body: { name: 'ok', extra: 1 },
            }),
          ),
        ).toMatchObject({ code: 'validation.failed' });
        // A system page is not saved.
        expect(
          await errorOf(
            run(SaveStorefrontPageLayout, admin, { page: 'home', body: { name: 'Home' } }),
          ),
        ).toEqual({ code: 'storefront.page-not-found' });
      });
    });
  });

  describe('pages that show plans (membership PR 1.4)', () => {
    const CLUB = id<'Program'>(0xc1);
    const SELLING = id<'Program'>(0xc2);
    const GOLD = id<'Plan'>(0xc3);
    const choice = (programId: string, audience: 'buyer' | 'seller'): PlanProgramChoice => ({
      id: programId,
      name: audience,
      audience,
      status: 'off',
      plans: [{ id: GOLD, name: 'Gold', published: false }],
      benefits: [],
    });
    const liveProgram = (programId: string): PageProgram => ({
      id: programId,
      audience: 'buyer',
      plans: [
        {
          id: GOLD,
          name: 'Gold',
          description: null,
          tone: 'gold',
          isDefault: false,
          offers: [
            {
              kind: 'pass',
              price: { amount: '9900', currency: code === 'AU' ? 'AUD' : 'ZZD' },
              months: 12,
              trialDays: 0,
            },
          ],
          audience: null,
          entry: null,
          stay: null,
          benefits: [],
        },
      ],
    });
    let choices: readonly PlanProgramChoice[] | null;
    let live: Map<string, PageProgram>;
    beforeEach(() => {
      choices = [choice(CLUB, 'buyer'), choice(SELLING, 'seller')];
      live = new Map();
      deps = {
        ...deps,
        planPrograms: {
          choices: () => Promise.resolve(choices),
          live: (_context, programId) => Promise.resolve(live.get(programId) ?? null),
          preview: () => Promise.resolve(null),
        },
      };
    });
    const detail = (page: string) =>
      value<PageDetailView>(run(ViewStorefrontPage, admin, { page }));
    const setup = async (page: string, programId: string) => {
      const { draft } = await detail(page);
      for (const [slot, entries] of Object.entries(draft.placements)) {
        for (const entry of entries) {
          await value(
            run(UpdateStorefrontModule, editor, {
              page,
              slot,
              placementId: entry.id,
              body: { config: { ...entry.config, programId } },
            }),
          );
        }
      }
    };
    const answer = (key: string) => run(ViewPublishedStorefrontPage, buyer, { key });
    const NOT_FOUND = { ok: false, error: { code: 'storefront.page-not-found' } };

    it('starts both pages for the admin and says "not found" to buyers until they are published', async () => {
      for (const key of ['club', 'sell-plans']) {
        expect((await detail(key)).draft.placements.main!.map((entry) => entry.module)).toEqual([
          'plan-cards',
          'plan-comparison',
          'plan-calculator',
        ]);
        expect(await answer(key)).toMatchObject(NOT_FOUND);
      }
    });

    it('publishes only with a program in every plan module', async () => {
      const [cards] = (await detail('club')).draft.placements.main!;
      const update = (config: unknown) =>
        run(UpdateStorefrontModule, editor, {
          page: 'club',
          slot: 'main',
          placementId: cards!.id,
          body: { config },
        });
      await value(update({ programId: CLUB, planIds: [GOLD] }));
      expect(await errorOf(publish(admin, 'club'))).toMatchObject({
        code: 'validation.failed',
        fields: [
          { path: 'slots.main[1]', code: 'needs-program' },
          { path: 'slots.main[2]', code: 'needs-program' },
        ],
      });
      expect(await errorOf(update({ programId: id<'Program'>(0xff) }))).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'config.programId', code: 'not-found' }],
      });
      expect(await errorOf(update({ programId: CLUB, price: '99' }))).toMatchObject({
        code: 'validation.failed',
      });
      choices = null;
      expect(await errorOf(update({ programId: CLUB }))).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'config.programId', code: 'unavailable' }],
      });
    });

    it('refuses My membership with a seller program', async () => {
      const add = (programId: string) =>
        run(AddStorefrontModule, editor, {
          page: 'club',
          slot: 'main',
          body: { module: 'my-membership', config: { programId } },
        });
      expect(await errorOf(add(SELLING))).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'config.programId', code: 'needs-buyer-program' }],
      });
      await value(add(CLUB));
    });

    it('refuses to publish a program that was retired after it was chosen', async () => {
      await setup('club', CLUB);
      choices = [choice(SELLING, 'seller')];
      expect(await errorOf(publish(admin, 'club'))).toMatchObject({
        code: 'validation.failed',
        fields: [{ path: 'slots.main[0].programId', code: 'not-found' }, {}, {}],
      });
      choices = null;
      expect(await errorOf(publish(admin, 'club'))).toMatchObject({
        fields: [{ path: 'slots', code: 'programs-unavailable' }],
      });
    });

    it('is found only while its program is live, with the numbers beside the modules', async () => {
      await setup('club', CLUB);
      await value(publish(admin, 'club'));
      expect(await answer('club')).toMatchObject(NOT_FOUND);

      live.set(CLUB, liveProgram(CLUB));
      const { page } = await value<{
        page: { slots: { modules: { config: object }[] }[]; programs: PageProgram[] };
      }>(answer('club'));
      expect(page.programs).toEqual([liveProgram(CLUB)]);
      const modules = page.slots.flatMap((slot) => slot.modules);
      expect(modules).toHaveLength(3);
      expect(JSON.stringify(modules)).not.toContain('amount');

      live.set(CLUB, { ...liveProgram(CLUB), plans: [] });
      expect(await answer('club')).toMatchObject(NOT_FOUND);
    });

    it('drops only the plan module from a landing page whose program is off', async () => {
      const created = await value<PageDetailView>(run(CreateStorefrontPage, editor, newPage));
      const add = (body: unknown) =>
        value(run(AddStorefrontModule, editor, { page: created.id, slot: 'main', body }));
      await add(shelf);
      await add({ module: 'plan-cards', config: { programId: CLUB } });
      await value(publish(admin, created.id!));
      const modules = async () => {
        const read = await value<{ page: { slots: { modules: { module: string }[] }[] } }>(
          landing(newPage.slug),
        );
        return read.page.slots.flatMap((slot) => slot.modules.map((entry) => entry.module));
      };
      expect(await modules()).not.toContain('plan-cards');
      expect(await modules()).toContain('product-shelf');
      live.set(CLUB, liveProgram(CLUB));
      expect(await modules()).toContain('plan-cards');
    });

    it('warns about a price in free text beside plans, and saves and publishes it all the same', async () => {
      await setup('club', CLUB);
      await value(
        run(AddStorefrontModule, editor, {
          page: 'club',
          slot: 'main',
          body: { module: 'banner', config: { title: 'Gold for A$99', image: IMAGE } },
        }),
      );
      const { priceFields, draft } = await detail('club');
      const banner = draft.placements.main!.find((entry) => entry.module === 'banner')!;
      expect(priceFields).toEqual([
        { slot: 'main', placementId: banner.id, module: 'banner', path: 'title' },
      ]);
      await value(publish(admin, 'club'));
      // The same words on a page without plans are nobody's business.
      await value(
        run(AddStorefrontModule, editor, {
          page: 'home',
          slot: 'main',
          body: { module: 'banner', config: { title: 'Dates for A$9', image: IMAGE } },
        }),
      );
      expect((await detail('home')).priceFields).toEqual([]);
    });

    it('names the programs for an admin who may read pages, and nobody else', async () => {
      expect(await value(run(ListStorefrontPlanPrograms, editor, {}))).toEqual(choices);
      expect(await errorOf(run(ListStorefrontPlanPrograms, buyer, {}))).toMatchObject({
        code: 'access.unauthenticated',
      });
    });
  });
});
