import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { AccessDeclaration } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { STOREFRONT_PAGE_READ } from '../contracts/permissions';
import { STOREFRONT_AUDIT_ACTIONS } from '../domain/audit';
import { defaultConfig, NO_ITEMS, storedConfig } from '../domain/showcases';
import { EMPTY_SLIDER } from '../domain/sliders';
import { RandomPagePreviewTokens } from '../infrastructure/random-page-preview-tokens';
import type { PagePreviewDependencies } from './page-preview-flow';
import type { PageRecord, VersionRecord } from './ports/page.repository';
import type { PagePreviewRecord, PagePreviewRepository } from './ports/page-preview.repository';
import { MemorySliderStore } from './slider/memory-slider-store';
import { InMemoryShowcases } from './testing/in-memory-showcases';
import { RedeemStorefrontPagePreview } from './use-cases/redeem-page-preview.use-case';
import { StartStorefrontPagePreview } from './use-cases/start-page-preview.use-case';

// The page preview (page editor PR 1.1) in memory on both Market fixtures: who may make a link,
// which pages and versions it shows, that it is spent once, expires after 15 minutes, dies with
// the admin's session or permission, never crosses a Market, and draws the page's showcases (live
// ones as buyers see them, a never-published draft from its draft, others only as a note).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-22T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const READER = id<'Account'>(0x5e);
const NOBODY = id<'Account'>(0x0b);
const SESSION = id<'Session'>(0x61);
const LANDING = id<'StorefrontPage'>(0xd1);
const CATEGORY = id<'StorefrontPage'>(0xd3);
const DRAFT = id<'StorefrontPageVersion'>(0xd2);
const PUBLISHED = id<'StorefrontPageVersion'>(0xd4);
const LIVE_SHOWCASE = id<'StorefrontShowcase'>(0xa1);
const DRAFT_SHOWCASE = id<'StorefrontShowcase'>(0xa2);
const PAUSED_SHOWCASE = id<'StorefrontShowcase'>(0xa3);
const LIBRARY_PICTURE = '01990000-0000-7000-8000-0000000000aa';
const DRAFT_PROGRAM = {
  id: '01990000-0000-7000-8000-0000000000c1',
  audience: 'buyer',
  plans: [],
  draft: true,
} as const;
const ACTIONS = new Set<string>(STOREFRONT_AUDIT_ACTIONS.map((a) => a.action));

class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown action ${entry.action}`);
    this.entries.push(entry);
    return Promise.resolve();
  }
}

/** The links in memory, kept apart per Market like the table. */
class InMemoryPreviews implements PagePreviewRepository {
  readonly rows: (PagePreviewRecord & { marketId: string; hash: string })[] = [];
  add(market: MarketContext, record: PagePreviewRecord, tokenHash: Uint8Array) {
    this.rows.push({
      ...record,
      marketId: market.marketId,
      hash: Buffer.from(tokenHash).toString('hex'),
    });
    return Promise.resolve();
  }
  redeem(market: MarketContext, tokenHash: Uint8Array, at: Temporal.Instant) {
    const hash = Buffer.from(tokenHash).toString('hex');
    const index = this.rows.findIndex(
      (row) =>
        row.marketId === market.marketId &&
        row.hash === hash &&
        row.redeemedAt === null &&
        Temporal.Instant.compare(row.expiresAt, at) > 0,
    );
    if (index < 0) return Promise.resolve(null);
    const spent = { ...this.rows[index]!, redeemedAt: at };
    this.rows[index] = spent;
    return Promise.resolve(spent);
  }
}

const page = (over: Partial<PageRecord> & Pick<PageRecord, 'id'>): PageRecord => ({
  kind: 'dynamic',
  systemKey: null,
  slug: 'eid-gifts',
  templateKey: 'campaign-landing',
  title: 'Eid gifts',
  seo: {},
  linked: null,
  startsAt: null,
  endsAt: null,
  archivedAt: null,
  archivedRedirect: null,
  createdAt: T0,
  updatedAt: T0,
  ...over,
});

const showcaseModule = (n: number, showcaseId: string) => ({
  id: `pl-${n}`,
  module: 'showcase',
  enabled: true,
  config: { showcaseId },
});

const sliderSlide = (headline: string) => ({
  id: '01990000-0000-7000-8000-000000000001',
  style: 'beside' as const,
  textSide: 'start' as const,
  background: 'plain' as const,
  picture: null,
  label: null,
  headline,
  text: null,
  buttonLabel: null,
  target: null,
  when: { kind: 'always' as const },
  show: { device: 'all' as const, categories: [], sellers: [] },
  sponsored: false,
});

const version = (over: Partial<VersionRecord> & Pick<VersionRecord, 'id'>): VersionRecord => ({
  pageId: LANDING,
  layout: null,
  layoutRevision: 1,
  versionNo: 2,
  state: 'draft',
  placements: {
    hero: [
      {
        id: 'pl-0',
        module: 'banner',
        enabled: true,
        config: { title: 'Eid gifts', image: { ref: 'campaign-default', alt: 'Eid gifts' } },
      },
    ],
    main: [
      showcaseModule(1, LIVE_SHOWCASE),
      showcaseModule(2, DRAFT_SHOWCASE),
      showcaseModule(3, PAUSED_SHOWCASE),
    ],
  },
  settings: null,
  createdAt: T0,
  createdBy: READER,
  updatedAt: T0,
  updatedBy: READER,
  editedBy: [READER],
  publishedAt: null,
  publishedBy: null,
  name: null,
  ...over,
});

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('page preview in market %s (other market %s)', (code, otherCode) => {
  const market = testMarketContext(code, 'default');
  const otherMarket = testMarketContext(otherCode, 'default');
  const clock = new FixedClock(T0);
  const gate = createUseCaseGate(markets, {
    check: (context: CallContext, declaration: AccessDeclaration) => {
      const actor = context.actor;
      const held = actor.kind === 'authenticated' && actor.accountId === READER;
      const rule = declaration.rule;
      const allowed =
        rule.kind !== 'permissions' || (held && rule.allOf.includes(STOREFRONT_PAGE_READ.key));
      return Promise.resolve(
        allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      );
    },
  });
  const adminIn = (target: MarketContext, accountId: Id<'Account'>) =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population: 'admin',
        accountId,
        sessionId: SESSION,
        sellerId: null,
      }),
      `pp-${accountId.slice(-4)}-${target.marketId.toLowerCase()}-abcd`,
    );
  const site = (target: MarketContext) => testCallContext(target, 'anonymous');
  const reader = adminIn(market, READER);
  const nobody = adminIn(market, NOBODY);

  let previews: InMemoryPreviews;
  let audit: RecordingAudit;
  let showcases: InMemoryShowcases;
  let sliders: MemorySliderStore;
  let pages: Map<string, { record: PageRecord; marketId: string; versions: VersionRecord[] }>;
  let programHolders: { accountId: string; sessionId: string }[];
  let staffHolds: boolean;
  let staffAsked: { accountId: string; sessionId: string }[];
  let origin: string | null;
  let start: StartStorefrontPagePreview;
  let redeem: RedeemStorefrontPagePreview;

  const putShowcase = (
    showcaseId: Id<'StorefrontShowcase'>,
    state: 'draft' | 'live' | 'paused',
    name: string,
  ) => {
    const versionId = id<'StorefrontShowcaseVersion'>(
      Number.parseInt(showcaseId.slice(-4), 16) + 0x100,
    );
    showcases.showcases.set(showcaseId, {
      id: showcaseId,
      content: 'product',
      internalName: name,
      state,
      startsAt: null,
      endsAt: null,
      recurrence: null,
      liveVersionId: state === 'draft' ? null : versionId,
      draftVersionId: state === 'draft' ? versionId : null,
      stateCounter: 1,
      rowVersion: 1,
      publishedAt: state === 'draft' ? null : T0,
      createdAt: T0,
      updatedAt: T0,
      marketId: market.marketId,
    });
    showcases.versionRows.set(versionId, {
      id: versionId,
      showcaseId,
      versionNo: 1,
      layout: 'carousel',
      sourceKind: 'specials',
      config: storedConfig(defaultConfig('product')),
      items: NO_ITEMS,
      createdAt: T0,
      updatedAt: T0,
      updatedBy: READER,
      publishedAt: state === 'draft' ? null : T0,
      publishedBy: state === 'draft' ? null : READER,
      marketId: market.marketId,
    });
  };

  beforeEach(() => {
    clock.set(T0);
    previews = new InMemoryPreviews();
    audit = new RecordingAudit();
    showcases = new InMemoryShowcases();
    sliders = new MemorySliderStore();
    programHolders = [];
    staffHolds = true;
    staffAsked = [];
    origin = 'https://shop.example';
    pages = new Map([
      [
        LANDING,
        {
          record: page({ id: LANDING }),
          marketId: market.marketId,
          versions: [
            version({ id: DRAFT }),
            version({ id: PUBLISHED, versionNo: 1, state: 'published', publishedAt: T0 }),
          ],
        },
      ],
      [
        CATEGORY,
        {
          record: page({
            id: CATEGORY,
            kind: 'system',
            systemKey: 'category',
            slug: null,
            templateKey: 'system.category',
          }),
          marketId: market.marketId,
          versions: [
            version({ id: id<'StorefrontPageVersion'>(0xd5), pageId: CATEGORY, placements: {} }),
          ],
        },
      ],
    ]);
    putShowcase(LIVE_SHOWCASE, 'live', 'Weekend deals');
    putShowcase(DRAFT_SHOWCASE, 'draft', 'Iftar favourites');
    putShowcase(PAUSED_SHOWCASE, 'paused', 'Eid gifts');
    const mine = (target: MarketContext, pageId: string) => {
      const entry = pages.get(pageId);
      return entry !== undefined && entry.marketId === target.marketId ? entry : null;
    };
    const deps = {
      unitOfWork: new FakeUnitOfWork(),
      showcases,
      sliders,
      pages: {
        summaries: () => Promise.resolve([]),
        findPage: (target: MarketContext, pageId: string) =>
          Promise.resolve(mine(target, pageId)?.record ?? null),
        lockPage: (target: MarketContext, pageId: string) =>
          Promise.resolve(mine(target, pageId)?.record ?? null),
        findSystemPage: (target: MarketContext, key: string) =>
          Promise.resolve(
            [...pages.values()].find(
              (entry) => entry.marketId === target.marketId && entry.record.systemKey === key,
            )?.record ?? null,
          ),
        findDraft: (target: MarketContext, pageId: string) =>
          Promise.resolve(mine(target, pageId)?.versions.find((v) => v.state === 'draft') ?? null),
        findPublished: (target: MarketContext, pageId: string) =>
          Promise.resolve(
            mine(target, pageId)?.versions.find((v) => v.state === 'published') ?? null,
          ),
        findVersion: (target: MarketContext, pageId: string, versionId: string) =>
          Promise.resolve(mine(target, pageId)?.versions.find((v) => v.id === versionId) ?? null),
      },
      slideImages: {
        existing: (_market: MarketContext, ids: readonly string[]) =>
          Promise.resolve(
            new Map(ids.filter((v) => v === LIBRARY_PICTURE).map((v) => [v, { hasMobile: true }])),
          ),
      },
      planPrograms: {
        preview: (_context: CallContext, holder: { accountId: string; sessionId: string }) => {
          programHolders.push(holder);
          return Promise.resolve(DRAFT_PROGRAM);
        },
      },
      audit,
      previews,
      previewTokens: new RandomPagePreviewTokens(),
      previewSite: { originOf: () => origin },
      previewStaff: {
        stillHolds: (_context: CallContext, holder: { accountId: string; sessionId: string }) => {
          staffAsked.push(holder);
          return Promise.resolve(staffHolds);
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
    } as unknown as PagePreviewDependencies;
    start = new StartStorefrontPagePreview(gate, deps);
    redeem = new RedeemStorefrontPagePreview(gate, deps);
  });

  const tokenOf = (url: string) => new URL(url).searchParams.get('token');

  async function started(version: 'draft' | 'published' = 'draft') {
    const result = await start.execute(reader, { page: LANDING, body: { version } });
    if (!result.ok) throw new Error(`not started: ${result.error.code}`);
    return result.value;
  }

  it('makes a one-time link to the site, keeps only its hash and audits no token', async () => {
    const link = await started();
    expect(link.url.startsWith('https://shop.example/page-preview?token=mpp1_')).toBe(true);
    expect(link.expiresAt.toString()).toBe('2026-12-22T00:15:00Z');
    expect(link).toMatchObject({ version: 'draft', versionNo: 2 });
    const token = tokenOf(link.url)!;
    expect(previews.rows).toHaveLength(1);
    expect(previews.rows[0]).toMatchObject({
      pageId: LANDING,
      versionId: DRAFT,
      adminAccountId: READER,
      adminSessionId: SESSION,
    });
    expect(JSON.stringify(previews.rows)).not.toContain(token);
    expect(audit.entries).toHaveLength(1);
    expect(audit.entries[0]).toMatchObject({ action: 'storefront.page.preview' });
    expect(JSON.stringify(audit.entries)).not.toContain(token);
  });

  it('refuses an admin without the read key, a bad version and pages it cannot draw', async () => {
    expect(
      await start.execute(nobody, { page: LANDING, body: { version: 'draft' } }),
    ).toMatchObject({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(await start.execute(reader, { page: LANDING, body: { version: 'old' } })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed' },
    });
    expect(
      await start.execute(reader, { page: 'navigation', body: { version: 'draft' } }),
    ).toMatchObject({ ok: false, error: { code: 'storefront.page-not-found' } });
    // A system page drawn inside its own list, and one never edited (template defaults only).
    expect(
      await start.execute(reader, { page: CATEGORY, body: { version: 'draft' } }),
    ).toMatchObject({ ok: false, error: { code: 'storefront.preview-not-available' } });
    expect(await start.execute(reader, { page: 'home', body: { version: 'draft' } })).toMatchObject(
      { ok: false, error: { code: 'storefront.preview-not-available' } },
    );
    pages.get(LANDING)!.versions = pages.get(LANDING)!.versions.filter((v) => v.state !== 'draft');
    expect(
      await start.execute(reader, { page: LANDING, body: { version: 'draft' } }),
    ).toMatchObject({ ok: false, error: { code: 'storefront.preview-not-available' } });
    origin = null;
    expect(
      await start.execute(reader, { page: LANDING, body: { version: 'published' } }),
    ).toMatchObject({ ok: false, error: { code: 'storefront.preview-unavailable' } });
    expect(previews.rows).toHaveLength(0);
    expect(audit.entries).toHaveLength(0);
  });

  it('never finds a page of another Market', async () => {
    const otherReader = adminIn(otherMarket, READER);
    expect(
      await start.execute(otherReader, { page: LANDING, body: { version: 'draft' } }),
    ).toMatchObject({ ok: false, error: { code: 'storefront.page-not-found' } });
  });

  it('draws the draft with its showcases: live as buyers see it, a draft from its draft', async () => {
    const token = tokenOf((await started()).url);
    const read = await redeem.execute(site(market), { token });
    if (!read.ok) throw new Error(read.error.code);
    expect(read.value.version).toBe('draft');
    expect(read.value.page).toMatchObject({
      kind: 'dynamic',
      slug: 'eid-gifts',
      title: 'Eid gifts',
      versionNo: 2,
    });
    expect(read.value.page.slots.find((slot) => slot.key === 'main')!.modules).toHaveLength(3);
    expect(read.value.showcases.map((s) => s.id)).toEqual([LIVE_SHOWCASE, DRAFT_SHOWCASE]);
    expect(read.value.notes).toEqual([
      { id: DRAFT_SHOWCASE, name: 'Iftar favourites', status: 'draft', shown: true },
      { id: PAUSED_SHOWCASE, name: 'Eid gifts', status: 'paused', shown: false },
    ]);
    expect(staffAsked).toEqual([{ accountId: READER, sessionId: SESSION }]);
  });

  it('draws a slider never published from its draft, a published one as buyers see it, and notes the rest', async () => {
    const [draft, changed, paused, empty] = [0xe1, 0xe2, 0xe3, 0xe4].map((n) =>
      id<'StorefrontSlider'>(n),
    );
    const stamp = { at: T0, by: READER };
    const put = async (
      sliderId: Id<'StorefrontSlider'>,
      name: string,
      ...versions: readonly (readonly ['draft' | 'published', string | null])[]
    ) => {
      for (const [index, [kind, headline]] of versions.entries()) {
        const record = {
          version: index + 1,
          kind,
          document: { ...EMPTY_SLIDER, slides: headline === null ? [] : [sliderSlide(headline)] },
          restoredFrom: null,
          changedAt: T0,
          changedBy: READER,
        };
        if (index === 0) await sliders.create(market, { id: sliderId, name }, record);
        else await sliders.append(market, sliderId, record);
      }
    };
    await put(draft!, 'Eid', ['draft', 'Never published']);
    await put(
      changed!,
      'Home top',
      ['draft', 'a'],
      ['published', 'Buyers see'],
      ['draft', 'Not yet'],
    );
    await put(paused!, 'Summer', ['draft', 'a'], ['published', 'Paused']);
    await sliders.setPaused(market, paused!, true, stamp);
    await put(empty!, 'Bakery', ['draft', 'a'], ['published', null]);
    const shown = pages.get(LANDING)!.versions.find((v) => v.state === 'draft')!;
    (shown.placements as Record<string, unknown[]>)['main'] = [draft, changed, paused, empty].map(
      (sliderId, n) => ({ id: `sl-${n}`, module: 'slider', enabled: true, config: { sliderId } }),
    );
    const read = await redeem.execute(site(market), { token: tokenOf((await started()).url) });
    if (!read.ok) throw new Error(read.error.code);
    expect(read.value.page.sliders.map((s) => s.slides.map((slide) => slide.headline))).toEqual([
      ['Never published'],
      ['Buyers see'],
    ]);
    expect(read.value.sliderNotes).toEqual([
      { id: draft, name: 'Eid', status: 'draft', shown: true },
      { id: paused, name: 'Summer', status: 'paused', shown: false },
      { id: empty, name: 'Bakery', status: 'empty', shown: false },
    ]);
  });

  it('gives a library picture of a module its paths in the preview, as the public page does', async () => {
    const draft = pages.get(LANDING)!.versions.find((v) => v.state === 'draft')!;
    const banner = (draft.placements as Record<string, { config: Record<string, unknown> }[]>)[
      'hero'
    ]![0]!;
    banner.config = { title: 'Eid', image: { ref: LIBRARY_PICTURE, alt: 'Eid' } };
    const read = await redeem.execute(site(market), { token: tokenOf((await started()).url) });
    if (!read.ok) throw new Error(read.error.code);
    const shown = read.value.page.slots.flatMap((slot) => slot.modules);
    const image = (
      shown.find((m) => m.module === 'banner')!.config as { image: Record<string, string> }
    ).image;
    expect(image['desktopUrl']).toBe(
      `/storefront/slide-images/${market.marketId}/${LIBRARY_PICTURE}/desktop`,
    );
    expect(image['mobileUrl']).toBe(
      `/storefront/slide-images/${market.marketId}/${LIBRARY_PICTURE}/mobile`,
    );
  });

  it('shows the published version when asked, and the draft settings only on the draft', async () => {
    pages.get(LANDING)!.versions[0] = version({
      id: DRAFT,
      settings: {
        title: 'Eid gifts 2027',
        slug: 'eid-2027',
        seo: {},
        linked: null,
        startsAt: null,
        endsAt: null,
      },
    });
    const draft = await redeem.execute(site(market), { token: tokenOf((await started()).url) });
    expect(draft).toMatchObject({ ok: true, value: { page: { title: 'Eid gifts 2027' } } });
    const published = await redeem.execute(site(market), {
      token: tokenOf((await started('published')).url),
    });
    expect(published).toMatchObject({
      ok: true,
      value: { version: 'published', page: { title: 'Eid gifts', versionNo: 1 } },
    });
  });

  it('is spent by the first read, even a refused one', async () => {
    const token = tokenOf((await started()).url);
    expect((await redeem.execute(site(market), { token })).ok).toBe(true);
    expect(await redeem.execute(site(market), { token })).toMatchObject({
      ok: false,
      error: { code: 'storefront.preview-invalid' },
    });
    const second = tokenOf((await started()).url);
    staffHolds = false;
    expect(await redeem.execute(site(market), { token: second })).toMatchObject({
      ok: false,
      error: { code: 'storefront.preview-invalid' },
    });
    staffHolds = true;
    expect((await redeem.execute(site(market), { token: second })).ok).toBe(false);
  });

  it('expires after 15 minutes, and refuses malformed and other-Market tokens alike', async () => {
    const late = tokenOf((await started()).url);
    clock.set(T0.add({ minutes: 15 }));
    expect(await redeem.execute(site(market), { token: late })).toMatchObject({
      ok: false,
      error: { code: 'storefront.preview-invalid' },
    });
    clock.set(T0);
    const elsewhere = tokenOf((await started()).url);
    expect(await redeem.execute(site(otherMarket), { token: elsewhere })).toMatchObject({
      ok: false,
      error: { code: 'storefront.preview-invalid' },
    });
    // Not spent by the other Market's attempt.
    expect((await redeem.execute(site(market), { token: elsewhere })).ok).toBe(true);
    for (const token of [undefined, 42, '', 'mpp1_short', `mlp1_${'a'.repeat(43)}`]) {
      expect(await redeem.execute(site(market), { token })).toMatchObject({
        ok: false,
        error: { code: 'storefront.preview-invalid' },
      });
    }
    expect(staffAsked).toHaveLength(1);
  });

  it('shows an earlier version by its id, as earlier, and refuses a draft, a discarded or a bad id', async () => {
    const pageVersions = pages.get(LANDING)!.versions;
    pageVersions[1] = version({ id: PUBLISHED, versionNo: 1, state: 'retired' });
    const link = await start.execute(reader, { page: LANDING, body: { versionId: PUBLISHED } });
    if (!link.ok) throw new Error(link.error.code);
    expect(link.value).toMatchObject({ version: 'earlier', versionNo: 1 });
    expect(audit.entries.at(-1)).toMatchObject({ after: { version: 'earlier', versionNo: 1 } });
    const read = await redeem.execute(site(market), { token: tokenOf(link.value.url) });
    expect(read).toMatchObject({ ok: true, value: { version: 'earlier' } });
    const draftId = pageVersions.find((v) => v.state === 'draft')!.id;
    for (const body of [
      { versionId: draftId },
      { versionId: 'not-an-id' },
      { versionId: PUBLISHED, version: 'published' },
    ]) {
      const refused = await start.execute(reader, { page: LANDING, body });
      expect(refused.ok).toBe(false);
    }
    // A version id of no version of this page (another page's, another Market's) is not found.
    expect(
      await start.execute(reader, {
        page: LANDING,
        body: { versionId: id<'StorefrontPageVersion'>(0xee) },
      }),
    ).toMatchObject({ ok: false, error: { code: 'storefront.preview-not-available' } });
    pageVersions[1] = version({ id: PUBLISHED, versionNo: 1, state: 'discarded' });
    expect(
      await start.execute(reader, { page: LANDING, body: { versionId: PUBLISHED } }),
    ).toMatchObject({ ok: false, error: { code: 'storefront.preview-not-available' } });
  });

  it('gives a library picture its paths in an earlier version too', async () => {
    const token = tokenOf((await started('published')).url);
    pages.get(LANDING)!.versions[1] = version({
      id: PUBLISHED,
      versionNo: 1,
      state: 'retired',
      placements: {
        main: [
          {
            id: 'pl-9',
            module: 'banner',
            enabled: true,
            config: { title: 'Old', image: { ref: LIBRARY_PICTURE, alt: 'Old' } },
          },
        ],
      },
    });
    const read = await redeem.execute(site(market), { token });
    if (!read.ok) throw new Error(read.error.code);
    expect(read.value.version).toBe('earlier');
    const banner = read.value.page.slots
      .flatMap((slot) => slot.modules)
      .find((m) => m.module === 'banner')!;
    expect((banner.config as { image: Record<string, string> }).image['desktopUrl']).toBe(
      `/storefront/slide-images/${market.marketId}/${LIBRARY_PICTURE}/desktop`,
    );
  });

  it('shows a version that has since been retired as earlier, and never one that was discarded', async () => {
    const token = tokenOf((await started('published')).url);
    pages.get(LANDING)!.versions[1] = version({ id: PUBLISHED, versionNo: 1, state: 'retired' });
    expect(await redeem.execute(site(market), { token })).toMatchObject({
      ok: true,
      value: { version: 'earlier' },
    });
    const second = tokenOf((await started('draft')).url);
    const draftIndex = pages.get(LANDING)!.versions.findIndex((v) => v.state === 'draft');
    pages.get(LANDING)!.versions[draftIndex] = version({
      id: DRAFT,
      versionNo: 2,
      state: 'discarded',
    });
    expect(await redeem.execute(site(market), { token: second })).toMatchObject({
      ok: false,
      error: { code: 'storefront.preview-invalid' },
    });
  });

  it('draws a plan page from its draft, with its program as the admin may read it', async () => {
    const CLUB_PAGE = id<'StorefrontPage'>(0xd6);
    pages.set(CLUB_PAGE, {
      record: page({
        id: CLUB_PAGE,
        kind: 'system',
        systemKey: 'club',
        slug: null,
        templateKey: 'system.membership',
      }),
      marketId: market.marketId,
      versions: [
        version({
          id: id<'StorefrontPageVersion'>(0xd7),
          pageId: CLUB_PAGE,
          placements: {
            main: [
              {
                id: 'pl-1',
                module: 'plan-cards',
                enabled: true,
                config: { programId: DRAFT_PROGRAM.id },
              },
            ],
          },
        }),
      ],
    });
    const link = await start.execute(reader, { page: 'club', body: { version: 'draft' } });
    if (!link.ok) throw new Error(link.error.code);
    const read = await redeem.execute(site(market), { token: tokenOf(link.value.url) });
    if (!read.ok) throw new Error(read.error.code);
    expect(read.value.page.programs).toEqual([DRAFT_PROGRAM]);
    expect(read.value.page.slots.flatMap((slot) => slot.modules)).toHaveLength(1);
    // Asked as the admin who opened the link, never as the site's visitor.
    expect(programHolders).toEqual([{ accountId: READER, sessionId: SESSION }]);
  });
});
