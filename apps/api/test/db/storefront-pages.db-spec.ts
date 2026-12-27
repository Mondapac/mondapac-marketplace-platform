import { canonicalJson, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { PageRecord } from '../../src/modules/storefront/application/ports/page.repository';
import { ViewLegalPageVersionSystem } from '../../src/modules/storefront/application/use-cases/view-legal-page-version-system.use-case';
import { PrismaPageRepository } from '../../src/modules/storefront/infrastructure/prisma-page.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { sha256ContentHash } from '../../src/platform/hashing/content-hash';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The storefront page store as the application role, in both Market fixtures: pages, their
// draft, published and retired versions, and old slugs; at most one draft and one published
// version per page (the partial unique indexes); the system/dynamic split, key formats and
// states (CHECKs); a page goes only after its versions; and never a read across Markets.

const T0 = Temporal.Instant.from('2026-10-17T10:00:00Z');
const CHECK = '23514';
// Prisma reports a violated unique index as P2002.
const UNIQUE = 'P2002';

describe.each(TEST_MARKETS)('storefront page store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  const by = ids.next<'Account'>();
  const stamp = (hours: number) => ({ at: T0.add({ hours }), by });
  let db: Persistence;
  let pages: PrismaPageRepository;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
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
  const code_ = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );
  let n = 0;
  const dynamicPage = (overrides: Partial<PageRecord> = {}): PageRecord => ({
    id: ids.next<'StorefrontPage'>(),
    kind: 'dynamic',
    systemKey: null,
    slug: `page-${code.toLowerCase()}-${(n += 1)}-${Date.now().toString(36)}`,
    templateKey: 'campaign-landing',
    title: 'Eid',
    seo: { title: 'Eid sale' },
    linked: { type: 'category', id: ids.next() },
    startsAt: T0,
    endsAt: T0.add({ hours: 48 }),
    archivedAt: null,
    archivedRedirect: null,
    createdAt: T0,
    updatedAt: T0,
    ...overrides,
  });
  const insert = (page: PageRecord) => value(market, () => pages.insertPage(market, page, by));
  const draft = (pageId: Id<'StorefrontPage'>, versionNo: number) => {
    const versionId = ids.next<'StorefrontPageVersion'>();
    return value(market, () =>
      pages.insertDraft(
        market,
        { id: versionId, pageId, versionNo, placements: { main: [] } },
        stamp(versionNo),
      ),
    ).then(() => versionId);
  };

  it('stores and reads a page with its settings, and never across Markets', async () => {
    const page = dynamicPage();
    await insert(page);
    const read = await value(market, () => pages.findPage(market, page.id));
    expect(read).toMatchObject({
      id: page.id,
      kind: 'dynamic',
      slug: page.slug,
      seo: { title: 'Eid sale' },
      linked: page.linked,
    });
    expect(read?.endsAt?.toString()).toBe(T0.add({ hours: 48 }).toString());
    expect((await value(market, () => pages.findBySlug(market, page.slug!)))?.id).toBe(page.id);
    expect(await value(other, () => pages.findPage(other, page.id))).toBeNull();
    expect(await value(other, () => pages.findBySlug(other, page.slug!))).toBeNull();
    expect((await value(market, () => pages.lockPage(market, page.id)))?.id).toBe(page.id);
    expect(await value(other, () => pages.lockPage(other, page.id))).toBeNull();

    await value(market, () =>
      pages.updatePage(
        market,
        page.id,
        { title: 'Eid 2026', linked: null, endsAt: null },
        stamp(1),
      ),
    );
    expect(await value(market, () => pages.findPage(market, page.id))).toMatchObject({
      title: 'Eid 2026',
      linked: null,
      endsAt: null,
    });
  });

  it('keeps one draft and one published version per page, and retires the one it replaces', async () => {
    const page = dynamicPage();
    await insert(page);
    const v1 = await draft(page.id, 1);
    expect(await code_(draft(page.id, 2))).toBe(UNIQUE);
    await value(market, () => pages.publishDraft(market, page.id, v1, stamp(2)));
    const v2 = await draft(page.id, 2);
    await value(market, () =>
      pages.updateDraft(market, v2, { main: [{ id: 'a', module: 'faq' }] }, stamp(3)),
    );
    await value(market, () =>
      pages.updateDraftSettings(market, v2, { title: 'Eid 2026', seo: {} }, stamp(3)),
    );
    expect(await value(market, () => pages.findDraft(market, page.id))).toMatchObject({
      placements: { main: [{ id: 'a', module: 'faq' }] },
      settings: { title: 'Eid 2026', seo: {} },
    });
    await value(market, () => pages.publishDraft(market, page.id, v2, stamp(4)));
    const versions = await value(market, () => pages.versions(market, page.id, 10));
    expect(versions.map((v) => [v.versionNo, v.state])).toEqual([
      [2, 'published'],
      [1, 'retired'],
    ]);
    expect(await value(market, () => pages.lastVersionNo(market, page.id))).toBe(2);
    expect(await value(market, () => pages.findDraft(market, page.id))).toBeNull();
    expect((await value(market, () => pages.findPublished(market, page.id)))?.id).toBe(v2);
    expect(await value(other, () => pages.findPublished(other, page.id))).toBeNull();
    const summaries = await value(market, () => pages.summaries(market));
    expect(summaries.find((s) => s.pageId === page.id)).toMatchObject({
      draftVersionNo: null,
      publishedVersionNo: 2,
    });
  });

  it('writes a layout with its placements in one statement, and keeps it when nothing names it', async () => {
    const page = dynamicPage();
    await insert(page);
    const v1 = await draft(page.id, 1);
    expect(await value(market, () => pages.findDraft(market, page.id))).toMatchObject({
      layout: null,
      layoutRevision: 1,
    });
    const layout = { main: [{ id: 'sec', preset: 'one', columns: [{ modules: ['a'] }] }] };
    await value(market, () =>
      pages.updateDraft(market, v1, { main: [{ id: 'a' }] }, stamp(2), true, {
        layout,
        revision: 2,
      }),
    );
    // A module's own edit names no layout: the layout and its revision stay.
    await value(market, () =>
      pages.updateDraft(market, v1, { main: [{ id: 'a', x: 1 }] }, stamp(3)),
    );
    expect(await value(market, () => pages.findDraft(market, page.id))).toMatchObject({
      placements: { main: [{ id: 'a', x: 1 }] },
      layout,
      layoutRevision: 2,
    });
    await value(market, () =>
      pages.updateDraft(market, v1, { main: [] }, stamp(4), true, { layout: null, revision: 3 }),
    );
    expect(await value(market, () => pages.findDraft(market, page.id))).toMatchObject({
      layout: null,
      layoutRevision: 3,
    });
    // The highest revision the page reached, in its own Market only.
    expect(await value(market, () => pages.lastLayoutRevision(market, page.id))).toBe(3);
    expect(await value(other, () => pages.lastLayoutRevision(other, page.id))).toBe(0);
    // A new draft can start above it.
    const next = dynamicPage();
    await insert(next);
    const started = ids.next<'StorefrontPageVersion'>();
    await value(market, () =>
      pages.insertDraft(
        market,
        { id: started, pageId: next.id, versionNo: 1, placements: { main: [] }, layoutRevision: 7 },
        stamp(5),
      ),
    );
    expect(await value(market, () => pages.findDraft(market, next.id))).toMatchObject({
      layoutRevision: 7,
    });
    // The database keeps an object layout and a revision of at least 1.
    expect(
      await code_(
        sql.query(`UPDATE storefront.page_versions SET layout = '[]'::jsonb WHERE id = $1`, [v1]),
      ),
    ).toBe(CHECK);
    expect(
      await code_(
        sql.query(`UPDATE storefront.page_versions SET layout_revision = 0 WHERE id = $1`, [v1]),
      ),
    ).toBe(CHECK);
  });

  it('remembers every admin who changed a draft, once each, but not the publisher', async () => {
    const page = dynamicPage();
    await insert(page);
    const v1 = await draft(page.id, 1);
    const second = { at: T0.add({ minutes: 5 }), by: ids.next<'Account'>() };
    const third = { at: T0.add({ minutes: 6 }), by: ids.next<'Account'>() };
    await value(market, () => pages.updateDraft(market, v1, { main: [] }, second));
    await value(market, () =>
      pages.updateDraftSettings(market, v1, { title: 'x', seo: {} }, second),
    );
    await value(market, () => pages.updateDraft(market, v1, { main: [] }, third, false));
    const read = await value(market, () => pages.findDraft(market, page.id));
    expect(read?.editedBy).toEqual([stamp(1).by, second.by]);
    expect(read?.createdBy).toBe(stamp(1).by);
    expect(read?.updatedBy).toBe(third.by);
    // At most 200 editors and no NULL entry, at the database.
    expect(
      await code_(
        sql.query(
          `UPDATE storefront.page_versions SET edited_by = array_append(edited_by, NULL) WHERE id = $1`,
          [v1],
        ),
      ),
    ).toBe(CHECK);
  });

  it('names the system pages, of those asked, that have a published version', async () => {
    const suffix = `${code.toLowerCase()}-${Date.now().toString(36)}`;
    const systemPage = (key: string): PageRecord =>
      dynamicPage({
        kind: 'system',
        systemKey: key,
        slug: null,
        linked: null,
        startsAt: null,
        endsAt: null,
        templateKey: 'system.info',
      });
    const live = systemPage(`about-${suffix}`);
    const drafted = systemPage(`terms-${suffix}`);
    await insert(live);
    await insert(drafted);
    const v1 = await draft(live.id, 1);
    await value(market, () => pages.publishDraft(market, live.id, v1, stamp(2)));
    await draft(drafted.id, 1);
    const asked = [live.systemKey!, drafted.systemKey!, `missing-${suffix}`];
    expect(await value(market, () => pages.publishedSystemKeys(market, asked))).toEqual([
      live.systemKey,
    ]);
    expect(await value(other, () => pages.publishedSystemKeys(other, asked))).toEqual([]);
    expect(await value(market, () => pages.publishedSystemKeys(market, []))).toEqual([]);
  });

  it('hashes the published legal page from its stored row, for its own Market', async () => {
    const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
    const view = new ViewLegalPageVersionSystem(
      createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) }),
      { unitOfWork: db.unitOfWork, pages, clock: new FixedClock(T0.add({ hours: 1 })) } as never,
    );
    const read = async (target: MarketContext, at?: Temporal.Instant) => {
      const answer = await view.execute(testCallContext(target, 'system'), {
        key: 'seller-terms',
        ...(at === undefined ? {} : { at }),
      });
      if (!answer.ok) throw new Error('refused');
      return answer.value;
    };
    const elsewhere = await read(other);
    const page = dynamicPage({
      kind: 'system',
      systemKey: 'seller-terms',
      slug: null,
      templateKey: 'legal',
      linked: null,
      startsAt: null,
      endsAt: null,
    });
    await value(market, () => pages.insertSystemPageIfAbsent(market, page, by));
    const stored = await value(market, () => pages.findSystemPage(market, 'seller-terms'));
    const versionId = await draft(stored!.id, 1);
    const spans = [{ text: 'Fees \u2013 \u0634\u0631\u0627\u06cc\u0637', bold: true }];
    const placements = {
      body: [
        {
          id: 'a',
          module: 'text-block',
          enabled: true,
          config: { blocks: [{ type: 'paragraph', spans }], weight: 1.5 },
        },
      ],
    };
    await value(market, () => pages.updateDraft(market, versionId, placements, stamp(0)));
    expect(await read(market)).toBeNull();
    await value(market, () => pages.publishDraft(market, stored!.id, versionId, stamp(1)));
    const canonical = canonicalJson({ placements, layout: null });
    if (!canonical.ok) throw new Error('not canonical');
    expect(await read(market)).toEqual({
      versionId,
      versionNo: 1,
      publishedAt: T0.add({ hours: 1 }),
      textHash: sha256ContentHash(new TextEncoder().encode(canonical.value)),
    });
    expect(await read(other)).toEqual(elsewhere);

    // What people read at an instant stays the answer after the next version.
    const secondId = await draft(stored!.id, 2);
    await value(market, () => pages.publishDraft(market, stored!.id, secondId, stamp(3)));
    const versionAt = async (minutes: number) =>
      (await read(market, T0.add({ minutes })))?.versionNo ?? null;
    expect(await Promise.all([59, 60, 179, 180].map(versionAt))).toEqual([null, 1, 1, 2]);
  });

  it('answers the address of the landing pages buyers can open, in their own Market', async () => {
    const open = dynamicPage({ startsAt: null, endsAt: null });
    const drafted = dynamicPage({ startsAt: null, endsAt: null });
    const later = dynamicPage({ startsAt: T0.add({ hours: 20 }), endsAt: T0.add({ hours: 30 }) });
    for (const page of [open, drafted, later]) await insert(page);
    for (const page of [open, later]) {
      const version = await draft(page.id, 1);
      await value(market, () => pages.publishDraft(market, page.id, version, stamp(2)));
    }
    await draft(drafted.id, 1);
    const ids = [open.id, drafted.id, later.id];
    const slugs = (m: MarketContext, hours: number) =>
      value(m, () => pages.liveLandingSlugs(m, ids, T0.add({ hours })));
    expect(await slugs(market, 5)).toEqual(new Map([[open.id, open.slug]]));
    expect((await slugs(market, 20)).get(later.id)).toBe(later.slug);
    // The end of the window is the first moment it is closed.
    expect((await slugs(market, 30)).has(later.id)).toBe(false);
    expect((await slugs(other, 5)).size).toBe(0);
    expect((await value(market, () => pages.liveLandingSlugs(market, [], T0))).size).toBe(0);
  });

  it('keeps slugs, system keys and old slugs unique per Market', async () => {
    const page = dynamicPage();
    await insert(page);
    expect(await code_(insert(dynamicPage({ slug: page.slug })))).toBe(UNIQUE);
    // The other Market may use the same slug.
    const elsewhere = { ...dynamicPage({ slug: page.slug }), linked: null };
    expect(await code_(value(other, () => pages.insertPage(other, elsewhere, by)))).toBe('allowed');

    const key = `home-${code.toLowerCase()}-${Date.now().toString(36)}`;
    const system = (): PageRecord =>
      dynamicPage({
        kind: 'system',
        systemKey: key,
        slug: null,
        linked: null,
        startsAt: null,
        endsAt: null,
        templateKey: 'system.home',
      });
    await insert(system());
    expect(await code_(insert(system()))).toBe(UNIQUE);
    // A concurrent first edit of a system page loses quietly, inside a unit that goes on.
    expect(
      await value(market, async () => {
        const inserted = await pages.insertSystemPageIfAbsent(market, system(), by);
        return [inserted, (await pages.findSystemPage(market, key))?.systemKey];
      }),
    ).toEqual([false, key]);
    expect((await value(market, () => pages.findSystemPage(market, key)))?.systemKey).toBe(key);

    const from = `old-${page.slug}`;
    const redirect = { id: ids.next<'StorefrontRedirect'>(), fromSlug: from, pageId: page.id };
    await value(market, () => pages.insertRedirect(market, redirect, T0));
    expect(await value(market, () => pages.findRedirect(market, from))).toBe(page.id);
    expect(await value(other, () => pages.findRedirect(other, from))).toBeNull();
    expect(
      await code_(
        value(market, () =>
          pages.insertRedirect(market, { ...redirect, id: ids.next<'StorefrontRedirect'>() }, T0),
        ),
      ),
    ).toBe(UNIQUE);
    await value(market, () => pages.deleteRedirect(market, from));
    expect(await value(market, () => pages.findRedirect(market, from))).toBeNull();
  });

  it('refuses a bad kind split, slug, state and scope at the database, and never deletes a page', async () => {
    const insertRow = (
      kind: string,
      systemKey: string | null,
      slug: string | null,
      marketId: string = market.marketId,
    ) =>
      code_(
        sql.query(
          `INSERT INTO storefront.pages (id, market_id, tenant_id, kind, system_key, slug, template_key, title, seo, created_at, updated_at, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, 'info-page', 'T', '{}'::jsonb, now(), now(), $7)`,
          [ids.next(), marketId, market.tenantId, kind, systemKey, slug, by],
        ),
      );
    expect(await insertRow('dynamic', null, null)).toBe(CHECK);
    expect(await insertRow('system', null, 'x')).toBe(CHECK);
    expect(await insertRow('dynamic', 'home', 'x')).toBe(CHECK);
    expect(await insertRow('dynamic', null, 'Bad Slug')).toBe(CHECK);
    expect(await insertRow('landing', null, 'x')).toBe(CHECK);
    expect(await insertRow('dynamic', null, 'x', 'bad mkt')).toBe(CHECK);

    const page = dynamicPage();
    await insert(page);
    const versionId = await draft(page.id, 1);
    expect(
      await code_(
        sql.query(`UPDATE storefront.page_versions SET state = 'live' WHERE id = $1`, [versionId]),
      ),
    ).toBe(CHECK);
    // A draft carries no publication stamp; a published version must carry one.
    expect(
      await code_(
        sql.query(`UPDATE storefront.page_versions SET state = 'published' WHERE id = $1`, [
          versionId,
        ]),
      ),
    ).toBe(CHECK);
    // A version's name (page editor PR 4.2): 1 to 80 characters, no control character, and the
    // application role may change only it on a published version.
    const rename = (value: string) =>
      code_(
        sql.query(`UPDATE storefront.page_versions SET name = $2 WHERE id = $1`, [
          versionId,
          value,
        ]),
      );
    expect(await rename('')).toBe(CHECK);
    expect(await rename('x'.repeat(81))).toBe(CHECK);
    expect(await rename('a\u0007b')).toBe(CHECK);
    expect(await rename('Spring sale')).toBe('allowed');
    // A dropped draft is `discarded`: no publication stamp, never `published` without one.
    expect(
      await code_(
        sql.query(
          `UPDATE storefront.page_versions SET state = 'discarded', published_at = now() WHERE id = $1`,
          [versionId],
        ),
      ),
    ).toBe(CHECK);
    expect(
      await code_(
        sql.query(`UPDATE storefront.page_versions SET state = 'discarded' WHERE id = $1`, [
          versionId,
        ]),
      ),
    ).toBe('allowed');
    // Kind, key and template never change, and a page that still has a version is not deleted
    // (what may be deleted: storefront-page-delete.db-spec.ts).
    expect(
      await code_(
        sql.query(`UPDATE storefront.pages SET template_key = 'info-page' WHERE id = $1`, [
          page.id,
        ]),
      ),
    ).toBe('42501');
    expect(await code_(sql.query(`DELETE FROM storefront.pages WHERE id = $1`, [page.id]))).toBe(
      '23503',
    );
  });
});
