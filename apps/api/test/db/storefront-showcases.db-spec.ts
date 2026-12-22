import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { PageRecord } from '../../src/modules/storefront/application/ports/page.repository';
import type {
  ShowcaseHealthRow,
  ShowcasePlacementRow,
  ShowcaseRecord,
} from '../../src/modules/storefront/application/ports/showcase.repository';
import { defaultConfig, storedConfig } from '../../src/modules/storefront/domain/showcases';
import { PrismaPageRepository } from '../../src/modules/storefront/infrastructure/prisma-page.repository';
import { PrismaShowcaseRepository } from '../../src/modules/storefront/infrastructure/prisma-showcase.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The showcase store as the application role, in both Market fixtures (design v5; Mojtaba's
// review): a showcase with its versions and item rows, the draft changed in place and frozen once
// published (triggers), the page placement projection with its cap of 8 per page version, the
// CHECKs, the grants (no content-type change, nothing deleted but item and placement rows) and
// never a read across Markets.

const T0 = Temporal.Instant.from('2026-12-22T00:00:00Z');
const CHECK = '23514';
const FINAL = '23001';
const DENIED = '42501';
/** The same refusals as Prisma names them, through the application's unit of work. */
const PRISMA_CHECK = 'P2039';
const PRISMA_FOREIGN_KEY = 'P2003';

describe.each(TEST_MARKETS)('storefront showcase store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  const by = ids.next<'Account'>();
  const stamp = (hours: number) => ({ at: T0.add({ hours }), by });
  let db: Persistence;
  let showcases: PrismaShowcaseRepository;
  let pages: PrismaPageRepository;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
    showcases = new PrismaShowcaseRepository(db.service);
    pages = new PrismaPageRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const codeOf = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );

  const showcaseRecord = (overrides: Partial<ShowcaseRecord> = {}): ShowcaseRecord => ({
    id: ids.next<'StorefrontShowcase'>(),
    content: 'product',
    internalName: 'Home deals',
    state: 'draft',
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
    ...overrides,
  });
  const config = defaultConfig('product');
  /** A showcase with one draft version holding two pins. */
  const withDraft = async (target = market) => {
    const showcase = showcaseRecord();
    const versionId = ids.next<'StorefrontShowcaseVersion'>();
    const pins = [ids.next(), ids.next()];
    await value(target, async () => {
      await showcases.insertShowcase(target, showcase, by);
      await showcases.insertVersion(
        target,
        {
          id: versionId,
          showcaseId: showcase.id,
          versionNo: 1,
          content: 'product',
          layout: config.layout,
          sourceKind: config.source.kind,
          config: storedConfig(config),
          items: { chosen: [], pinned: pins, excluded: [] },
        },
        stamp(0),
      );
      await showcases.updateShowcase(target, showcase.id, { draftVersionId: versionId }, stamp(0));
    });
    return { showcase, versionId, pins };
  };
  const publish = (
    showcaseId: Id<'StorefrontShowcase'>,
    versionId: Id<'StorefrontShowcaseVersion'>,
  ) =>
    value(market, async () => {
      await showcases.markPublished(market, versionId, stamp(1));
      await showcases.updateShowcase(
        market,
        showcaseId,
        {
          state: 'live',
          liveVersionId: versionId,
          draftVersionId: null,
          publishedAt: T0.add({ hours: 1 }),
          bumpState: true,
        },
        stamp(1),
      );
    });

  let n = 0;
  const pageWithDraft = async (target = market) => {
    const page: PageRecord = {
      id: ids.next<'StorefrontPage'>(),
      kind: 'dynamic',
      systemKey: null,
      slug: `showcase-${code.toLowerCase()}-${(n += 1)}-${Date.now().toString(36)}`,
      templateKey: 'campaign-landing',
      title: 'Eid',
      seo: {},
      linked: null,
      startsAt: null,
      endsAt: null,
      archivedAt: null,
      archivedRedirect: null,
      createdAt: T0,
      updatedAt: T0,
    };
    const versionId = ids.next<'StorefrontPageVersion'>();
    await value(target, async () => {
      await pages.insertPage(target, page, by);
      await pages.insertDraft(
        target,
        { id: versionId, pageId: page.id, versionNo: 1, placements: { main: [] } },
        stamp(0),
      );
    });
    return { page, versionId };
  };
  const placement = (
    showcaseId: Id<'StorefrontShowcase'>,
    pageVersionId: Id<'StorefrontPageVersion'>,
    i: number,
    state: 'draft' | 'published' = 'draft',
  ): ShowcasePlacementRow => ({
    showcaseId,
    pageVersionId,
    versionState: state,
    slotKey: 'main',
    placementId: `p${i}`,
    sortOrder: i,
    enabled: true,
  });

  it('stores a showcase with its draft and items, and never reads across Markets', async () => {
    const { showcase, versionId, pins } = await withDraft();
    const read = await value(market, () => showcases.findShowcase(market, showcase.id));
    expect(read).toMatchObject({ id: showcase.id, state: 'draft', draftVersionId: versionId });
    const version = await value(market, () =>
      showcases.findVersion(market, showcase.id, versionId),
    );
    expect(version).toMatchObject({ versionNo: 1, layout: 'carousel', sourceKind: 'bestsellers' });
    expect(version!.config).toEqual(storedConfig(config));
    expect(version!.items).toEqual({ chosen: [], pinned: pins, excluded: [] });
    expect(await value(other, () => showcases.findShowcase(other, showcase.id))).toBeNull();
    expect(await value(other, () => showcases.lockShowcase(other, showcase.id))).toBeNull();
    expect(
      await value(other, () => showcases.findVersion(other, showcase.id, versionId)),
    ).toBeNull();
    expect(
      (await value(other, () => showcases.listShowcases(other, 1000))).map((s) => s.id),
    ).not.toContain(showcase.id);
    expect(
      (await value(market, () => showcases.listShowcases(market, 1000))).find(
        (s) => s.id === showcase.id,
      ),
    ).toMatchObject({
      layout: 'carousel',
      sourceKind: 'bestsellers',
      publishedPages: 0,
      draftPages: 0,
    });
  });

  it('changes a draft in place, and refuses any change once it is published', async () => {
    const { showcase, versionId } = await withDraft();
    const grid = { ...config, layout: 'grid' as const, rows: 2 };
    await value(market, () =>
      showcases.updateDraftVersion(
        market,
        showcase,
        versionId,
        {
          layout: 'grid',
          sourceKind: grid.source.kind,
          config: storedConfig(grid),
          items: { chosen: [], pinned: [], excluded: [] },
        },
        stamp(1),
      ),
    );
    expect(
      (await value(market, () => showcases.findVersion(market, showcase.id, versionId)))!.items
        .pinned,
    ).toEqual([]);
    await publish(showcase.id, versionId);
    expect(
      (await value(market, () => showcases.findShowcase(market, showcase.id)))!.stateCounter,
    ).toBe(1);
    expect(
      await codeOf(
        sql.query(`UPDATE storefront.showcase_versions SET layout = 'carousel' WHERE id = $1`, [
          versionId,
        ]),
      ),
    ).toBe(FINAL);
    expect(
      await codeOf(
        sql.query(
          `INSERT INTO storefront.showcase_version_items (market_id, tenant_id, showcase_id, version_id, role, target_type, target_id, position)
           VALUES ($1, $2, $3, $4, 'pinned', 'product', $5, 0)`,
          [market.marketId, market.tenantId, showcase.id, versionId, ids.next()],
        ),
      ),
    ).toBe(FINAL);
    // The app role holds no DELETE; the trigger stops even the owner role (Mojtaba's review).
    expect(
      await codeOf(
        sql.query(`DELETE FROM storefront.showcase_versions WHERE id = $1`, [versionId]),
      ),
    ).toBe(DENIED);
    const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    try {
      expect(
        await codeOf(
          owner.query(`DELETE FROM storefront.showcase_versions WHERE id = $1`, [versionId]),
        ),
      ).toBe(FINAL);
    } finally {
      await owner.end();
    }
  });

  it.each(['similar', 'same-brand', 'same-seller', 'bought-together', 'picked'] as const)(
    'stores a draft with the related source %s',
    async (kind) => {
      const { showcase, versionId } = await withDraft();
      const related = { ...config, source: { kind } };
      await value(market, () =>
        showcases.updateDraftVersion(
          market,
          showcase,
          versionId,
          {
            layout: 'carousel',
            sourceKind: kind,
            config: storedConfig(related),
            items: { chosen: [], pinned: [], excluded: [] },
          },
          stamp(1),
        ),
      );
      expect(
        await value(market, () => showcases.findVersion(market, showcase.id, versionId)),
      ).toMatchObject({ sourceKind: kind });
    },
  );

  it.each(['for-you', 'recently-viewed'] as const)(
    'stores a draft with the personal source %s, and no unknown source kind',
    async (kind) => {
      const { showcase, versionId } = await withDraft();
      const personal = { ...config, source: { kind } };
      await value(market, () =>
        showcases.updateDraftVersion(
          market,
          showcase,
          versionId,
          {
            layout: 'carousel',
            sourceKind: kind,
            config: storedConfig(personal),
            items: { chosen: [], pinned: [], excluded: [] },
          },
          stamp(1),
        ),
      );
      expect(
        await value(market, () => showcases.findVersion(market, showcase.id, versionId)),
      ).toMatchObject({ sourceKind: kind });
      expect(
        await codeOf(
          sql.query(
            `UPDATE storefront.showcase_versions
                SET source_kind = 'everyone', config = jsonb_set(config, '{source,kind}', '"everyone"')
              WHERE id = $1`,
            [versionId],
          ),
        ),
      ).toBe(CHECK);
    },
  );

  it('keeps the CHECKs: the layout matches the stored settings, a live showcase has a version', async () => {
    const { showcase, versionId } = await withDraft();
    expect(
      await codeOf(
        sql.query(`UPDATE storefront.showcase_versions SET layout = 'grid' WHERE id = $1`, [
          versionId,
        ]),
      ),
    ).toBe(CHECK);
    expect(
      await codeOf(
        sql.query(`UPDATE storefront.showcases SET state = 'live' WHERE id = $1`, [showcase.id]),
      ),
    ).toBe(CHECK);
    expect(
      await codeOf(
        sql.query(`UPDATE storefront.showcases SET starts_at = $2, ends_at = $2 WHERE id = $1`, [
          showcase.id,
          T0.toString(),
        ]),
      ),
    ).toBe(CHECK);
  });

  it('stores a weekly recurrence with its end date, removes it, and keeps its CHECKs (phase 5)', async () => {
    const { showcase } = await withDraft();
    const weekend = { preset: 'weekend', days: [6, 7], from: '18:00', to: '02:00' } as const;
    await value(market, () =>
      showcases.updateShowcase(
        market,
        showcase.id,
        { endsAt: T0.add({ hours: 720 }), recurrence: weekend },
        stamp(1),
      ),
    );
    expect(
      (await value(market, () => showcases.findShowcase(market, showcase.id)))!.recurrence,
    ).toEqual(weekend);
    expect(
      (await value(market, () => showcases.listShowcases(market, 1000))).find(
        (s) => s.id === showcase.id,
      )!.recurrence,
    ).toEqual(weekend);
    const set = (json: unknown, endsAt: string | null = T0.add({ hours: 720 }).toString()) =>
      codeOf(
        sql.query(`UPDATE storefront.showcases SET recurrence = $2, ends_at = $3 WHERE id = $1`, [
          showcase.id,
          JSON.stringify(json),
          endsAt,
        ]),
      );
    // No end date, an unknown preset, no days, a bad time, an extra key: all refused.
    expect(await set(weekend, null)).toBe(CHECK);
    expect(await set({ ...weekend, preset: 'holiday' })).toBe(CHECK);
    expect(await set({ ...weekend, days: [] })).toBe(CHECK);
    expect(await set({ ...weekend, days: [1, 2, 3, 4, 5, 6, 7, 1] })).toBe(CHECK);
    expect(await set({ ...weekend, from: '24:00' })).toBe(CHECK);
    expect(await set({ ...weekend, to: '7pm' })).toBe(CHECK);
    expect(await set({ ...weekend, note: 'x' })).toBe(CHECK);
    expect(await set({ ...weekend, days: [0] })).toBe(CHECK);
    expect(await set({ ...weekend, days: [8] })).toBe(CHECK);
    expect(await set({ ...weekend, days: [1.5] })).toBe(CHECK);
    expect(await set({ ...weekend, days: ['6'] })).toBe(CHECK);
    expect(await set({ ...weekend, to: '00:00' })).toBe(CHECK);
    expect(await set({ ...weekend, to: '18:00' })).toBe(CHECK);
    expect(await set([weekend])).toBe(CHECK);
    expect(await set({ ...weekend, to: '24:00' })).toBe('allowed');
    // A repeated day passes the database; it is folded on read and the list still loads.
    expect(await set({ ...weekend, days: [7, 6, 7] })).toBe('allowed');
    expect(
      (await value(market, () => showcases.findShowcase(market, showcase.id)))!.recurrence,
    ).toEqual({ ...weekend, days: [6, 7] });
    expect(
      (await value(market, () => showcases.listShowcases(market, 1000))).some(
        (s) => s.id === showcase.id,
      ),
    ).toBe(true);
    await value(market, () =>
      showcases.updateShowcase(market, showcase.id, { recurrence: null }, stamp(2)),
    );
    expect(
      (await value(market, () => showcases.findShowcase(market, showcase.id)))!.recurrence,
    ).toBeNull();
  });

  it('replaces the health rows of one Market only, keeps their CHECKs, and grants no update', async () => {
    const first = await withDraft();
    await publish(first.showcase.id, first.versionId);
    const second = await withDraft();
    await publish(second.showcase.id, second.versionId);
    const elsewhere = await withDraft(other);
    const row = (
      showcase: { showcase: ShowcaseRecord; versionId: Id<'StorefrontShowcaseVersion'> },
      overrides: Partial<ShowcaseHealthRow> = {},
    ): ShowcaseHealthRow => ({
      showcaseId: showcase.showcase.id,
      versionId: showcase.versionId,
      stateCounter: 1,
      shown: 'source',
      reason: null,
      itemCount: 12,
      checkedAt: T0.add({ hours: 2 }),
      ...overrides,
    });
    await value(other, () =>
      showcases.replaceHealth(other, [row(elsewhere, { stateCounter: 0, itemCount: 4 })]),
    );
    await value(market, () =>
      showcases.replaceHealth(market, [
        row(first),
        row(second, { shown: 'hidden', reason: 'too-few', itemCount: 0 }),
      ]),
    );
    const mine = await value(market, () => showcases.healthRows(market));
    expect([...mine].sort((a, b) => a.showcaseId.localeCompare(b.showcaseId))).toEqual(
      [row(first), row(second, { shown: 'hidden', reason: 'too-few', itemCount: 0 })].sort((a, b) =>
        a.showcaseId.localeCompare(b.showcaseId),
      ),
    );

    // The next run replaces this Market's rows; the other Market's stay.
    await value(market, () => showcases.replaceHealth(market, [row(second)]));
    expect(
      (await value(market, () => showcases.healthRows(market))).map((r) => r.showcaseId),
    ).toEqual([second.showcase.id]);
    expect(
      (await value(other, () => showcases.healthRows(other))).map((r) => r.showcaseId),
    ).toEqual([elsewhere.showcase.id]);

    const insert = (shown: string, reason: string | null, count: number) =>
      sql.query(
        `INSERT INTO storefront.showcase_health
           (market_id, tenant_id, showcase_id, version_id, state_counter, shown, reason,
            item_count, checked_at)
         VALUES ($1, 'default', $2, $3, 1, $4, $5, $6, now())`,
        [code, first.showcase.id, first.versionId, shown, reason, count],
      );
    expect(await codeOf(insert('hidden', null, 0))).toBe(CHECK);
    expect(await codeOf(insert('source', 'too-few', 3))).toBe(CHECK);
    expect(await codeOf(insert('shown', null, 3))).toBe(CHECK);
    expect(await codeOf(insert('source', null, 25))).toBe(CHECK);
    // A row names a showcase of its own Market.
    expect(
      await codeOf(
        sql.query(
          `INSERT INTO storefront.showcase_health
             (market_id, tenant_id, showcase_id, version_id, state_counter, shown, reason,
              item_count, checked_at)
           VALUES ($1, 'default', $2, $3, 1, 'source', NULL, 3, now())`,
          [code, elsewhere.showcase.id, elsewhere.versionId],
        ),
      ),
    ).toBe('23503');
    expect(
      await codeOf(
        sql.query(`UPDATE storefront.showcase_health SET item_count = 1 WHERE market_id = $1`, [
          code,
        ]),
      ),
    ).toBe(DENIED);
  });

  it('grants no content-type change and no delete of a showcase or a version', async () => {
    const { showcase, versionId } = await withDraft();
    expect(
      await codeOf(
        sql.query(`UPDATE storefront.showcases SET content = 'brand' WHERE id = $1`, [showcase.id]),
      ),
    ).toBe(DENIED);
    expect(
      await codeOf(sql.query(`DELETE FROM storefront.showcases WHERE id = $1`, [showcase.id])),
    ).toBe(DENIED);
    expect(
      await codeOf(
        sql.query(`DELETE FROM storefront.showcase_versions WHERE id = $1`, [versionId]),
      ),
    ).toBe(DENIED);
    expect(
      await codeOf(
        sql.query(`UPDATE storefront.showcase_versions SET version_no = 2 WHERE id = $1`, [
          versionId,
        ]),
      ),
    ).toBe(DENIED);
  });

  it('rewrites the placements of a page, reads where a showcase is used, and caps a page at 8', async () => {
    const { showcase, versionId } = await withDraft();
    await publish(showcase.id, versionId);
    const { page, versionId: pageVersionId } = await pageWithDraft();
    await value(market, () =>
      showcases.replacePagePlacements(
        market,
        page.id,
        [placement(showcase.id, pageVersionId, 0)],
        () => ids.next(),
      ),
    );
    expect(await value(market, () => showcases.usesOf(market, showcase.id))).toEqual([
      expect.objectContaining({
        pageId: page.id,
        pageKind: 'dynamic',
        slug: page.slug,
        pageTitle: 'Eid',
        slotKey: 'main',
        versionState: 'draft',
      }),
    ]);
    expect(await value(market, () => showcases.isOnPublishedPage(market, showcase.id))).toBe(false);
    expect(await value(other, () => showcases.usesOf(other, showcase.id))).toEqual([]);

    const nine = Array.from({ length: 9 }, (_, i) => placement(showcase.id, pageVersionId, i));
    expect(
      await codeOf(
        value(market, () =>
          showcases.replacePagePlacements(market, page.id, nine, () => ids.next()),
        ),
      ),
    ).toBe(PRISMA_CHECK);
    // The unit rolled back: the earlier row stands.
    expect(await value(market, () => showcases.usesOf(market, showcase.id))).toHaveLength(1);
    await value(market, () =>
      showcases.replacePagePlacements(market, page.id, nine.slice(0, 8), () => ids.next()),
    );
    expect(await value(market, () => showcases.usesOf(market, showcase.id))).toHaveLength(8);
    await value(market, () =>
      showcases.replacePagePlacements(market, page.id, [], () => ids.next()),
    );
    expect(await value(market, () => showcases.usesOf(market, showcase.id))).toEqual([]);
  });

  it("refuses a placement row that names another page's version or another Market's showcase", async () => {
    const { showcase } = await withDraft();
    const first = await pageWithDraft();
    const second = await pageWithDraft();
    expect(
      await codeOf(
        value(market, () =>
          showcases.replacePagePlacements(
            market,
            first.page.id,
            [placement(showcase.id, second.versionId, 0)],
            () => ids.next(),
          ),
        ),
      ),
    ).toBe(PRISMA_FOREIGN_KEY);
    const foreign = await withDraft(other);
    expect(
      await codeOf(
        value(market, () =>
          showcases.replacePagePlacements(
            market,
            first.page.id,
            [placement(foreign.showcase.id, first.versionId, 0)],
            () => ids.next(),
          ),
        ),
      ),
    ).toBe(PRISMA_FOREIGN_KEY);
  });
});
