import { err, ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import {
  sliderVersionKey,
  type NewSliderVersion,
  type SliderPlacementRow,
  type SliderRecord,
} from '../../src/modules/storefront/application/ports/slider.store';
import {
  EMPTY_SLIDER,
  SLIDER_LIMITS,
  type SliderDocument,
  type SliderSlide,
} from '../../src/modules/storefront/domain/sliders';
import { PrismaPageRepository } from '../../src/modules/storefront/infrastructure/prisma-page.repository';
import { PrismaSliderStore } from '../../src/modules/storefront/infrastructure/prisma-slider.store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The slider tables (CMS › Sliders, phase 1) as the application role, in both Market fixtures:
// versions are written once with their pictures, the slider's lock puts two admins in a row, a
// refused unit leaves nothing, the 100 places of a Market hold under a race, one Market never sees
// or names another's slider, a damaged document is never served, and the CHECKs and keys hold.

let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
type SliderId = Id<'StorefrontSlider'>;

describe.each(TEST_MARKETS)('sliders in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const by = uuid7() as Id<'Account'>;
  const at = Temporal.Instant.from('2026-12-23T01:00:00Z');
  const stamp = { at, by };
  let persistence: Persistence;
  let sql: Client;
  let store: PrismaSliderStore;
  let pages: PrismaPageRepository;

  beforeAll(async () => {
    persistence = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    store = new PrismaSliderStore(persistence.service);
    pages = new PrismaPageRepository(persistence.service);
  });
  afterAll(async () => {
    await sql.end();
    await persistence.close();
  });
  // Each test starts with every place of this Market free.
  beforeEach(() =>
    sql.query(
      `UPDATE storefront.sliders SET archived_at = now(),
         paused_at = CASE WHEN published_version IS NULL THEN NULL ELSE now() END
       WHERE market_id = $1 AND archived_at IS NULL`,
      [market.marketId],
    ),
  );

  const inUnit = async <T>(work: () => Promise<T>, target = market): Promise<T> => {
    const result = await persistence.unitOfWork.run<T, never>(target, async () => ok(await work()));
    if (!result.ok) throw new Error('refused');
    return result.value;
  };
  const slide = (over: Partial<SliderSlide> = {}): SliderSlide => ({
    id: uuid7(),
    style: 'beside',
    textSide: 'start',
    background: 'plain',
    picture: null,
    label: null,
    headline: 'Eid table',
    text: null,
    buttonLabel: null,
    target: null,
    when: { kind: 'always' },
    show: { device: 'all', categories: [], sellers: [] },
    sponsored: false,
    ...over,
  });
  const documentOf = (...slides: SliderSlide[]): SliderDocument => ({ ...EMPTY_SLIDER, slides });
  const version = (n: number, over: Partial<NewSliderVersion> = {}): NewSliderVersion => ({
    version: n,
    kind: 'draft',
    document: EMPTY_SLIDER,
    restoredFrom: null,
    changedAt: at,
    changedBy: by,
    ...over,
  });
  const create = async (name: string, target = market): Promise<SliderId> => {
    const id = uuid7() as SliderId;
    const outcome = await inUnit(() => store.create(target, { id, name }, version(1)), target);
    expect(outcome).toBe('created');
    return id;
  };
  /** Appends the next version from `expected`, like the use case: lock, compare, append. */
  const append = async (id: SliderId, expected: number, over: Partial<NewSliderVersion> = {}) => {
    const result = await persistence.unitOfWork.run<true, false>(market, async () => {
      const slider = await store.lock(market, id);
      if (slider?.version !== expected) return err(false);
      await store.append(market, id, version(expected + 1, over));
      return ok(true);
    });
    return result.ok;
  };
  const find = (id: SliderId) => inUnit(() => store.find(market, id));
  const versionAt = async (id: SliderId, n: number, target = market) => {
    const ref = { sliderId: id, version: n };
    const found = await inUnit(() => store.versions(target, [ref]), target);
    return found.get(sliderVersionKey(ref)) ?? null;
  };
  const off = async (id: SliderId) => [
    ...(await inUnit(() => store.slidesOff(market, [id]))).get(id)!,
  ];
  const image = async (target = market): Promise<string> => {
    const id = uuid7();
    await sql.query(
      `INSERT INTO storefront.slide_images
         (market_id, tenant_id, id, uploader_account_id, has_mobile, pixel_width, pixel_height,
          byte_size, created_at)
       VALUES ($1, $2, $3, $4, false, 1600, 800, 1000, now())`,
      [target.marketId, target.tenantId, id, by],
    );
    return id;
  };

  it('keeps versions insert-only, moves the slider with them and reads them back', async () => {
    const id = await create('Hero');
    const document = documentOf(slide(), slide());
    expect(await append(id, 1, { document })).toBe(true);
    await inUnit(async () => {
      await store.lock(market, id);
      await store.submit(market, id, 2, stamp);
    });
    expect(await find(id)).toMatchObject({ submittedVersion: 2, submittedAt: at, submittedBy: by });
    expect(await append(id, 2, { document, kind: 'published' })).toBe(true);
    expect(await append(id, 3, { document, restoredFrom: 3 })).toBe(true);
    expect(await find(id)).toEqual({
      id,
      name: 'Hero',
      version: 4,
      publishedVersion: 3,
      pausedAt: null,
      submittedVersion: 2,
      submittedAt: at,
      submittedBy: by,
      updatedAt: at,
      updatedBy: by,
    } satisfies SliderRecord);
    expect(await versionAt(id, 4)).toEqual(version(4, { document, restoredFrom: 3 }));
    const published = await inUnit(() => store.published(market, id, 5));
    expect(published.map((record) => record.version)).toEqual([3]);
    await inUnit(() => store.rename(market, id, 'Renamed', stamp));
    expect((await inUnit(() => store.list(market))).map((row) => row.name)).toEqual(['Renamed']);
  });

  it('puts two admins in a row: the second sees the first and is refused', async () => {
    const id = await create('Race');
    const drafts = [documentOf(slide()), documentOf(slide())];
    const answers = await Promise.all(drafts.map((document) => append(id, 1, { document })));
    expect([...answers].sort()).toEqual([false, true]);
    expect((await versionAt(id, 2))?.document).toEqual(drafts[answers[0] ? 0 : 1]);
    expect((await find(id))?.version).toBe(2);
  });

  it('makes a switch wait for a publish that holds the slider', async () => {
    const id = await create('Switch');
    const kept = slide();
    const gone = slide();
    await append(id, 1, { document: documentOf(kept, gone), kind: 'published' });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const ready = new Promise<void>((resolve) => (locked = resolve));
    const publish = inUnit(async () => {
      await store.lock(market, id);
      locked();
      await held;
      await store.append(market, id, version(3, { document: documentOf(kept), kind: 'published' }));
    });
    await ready;
    const seen = inUnit(async () => (await store.lock(market, id))?.publishedVersion);
    release();
    await publish;
    // The switch decides on the version the publish left, not on the one before it.
    expect(await seen).toBe(3);
  });

  it('raises the row version with a change, never with a lock alone', async () => {
    const id = await create('Counter');
    const counter = async () =>
      (
        await sql.query<{ n: number }>(
          'SELECT row_version AS n FROM storefront.sliders WHERE id = $1',
          [id],
        )
      ).rows[0]?.n;
    await inUnit(() => store.lock(market, id));
    expect(await counter()).toBe(1);
    await inUnit(() => store.rename(market, id, 'Renamed', stamp));
    expect(await counter()).toBe(2);
  });

  it('switches slides at once and clears the switch of a slide that left', async () => {
    const id = await create('Slides');
    const [one, two] = [slide(), slide()];
    await append(id, 1, { document: documentOf(one, two), kind: 'published' });
    const turn = (slideId: string, on: boolean) =>
      inUnit(async () => {
        await store.lock(market, id);
        await store.switchSlide(market, id, slideId, on, stamp);
      });
    await turn(one.id, false);
    await turn(one.id, false);
    await turn(two.id, false);
    expect((await off(id)).sort()).toEqual([one.id, two.id].sort());
    // A draft keeps every switch; a publish keeps those of the slides it holds.
    await append(id, 2, { document: documentOf(two) });
    expect(await off(id)).toHaveLength(2);
    await append(id, 3, { document: documentOf(two), kind: 'published' });
    expect(await off(id)).toEqual([two.id]);
    await turn(two.id, true);
    expect(await off(id)).toEqual([]);
  });

  it('pauses, resumes and archives; an archived slider is not found and takes no write', async () => {
    const id = await create('Old');
    await append(id, 1, { document: documentOf(slide()), kind: 'published' });
    const act = (work: () => Promise<void>) =>
      inUnit(async () => {
        await store.lock(market, id);
        await work();
      });
    await act(() => store.setPaused(market, id, true, stamp));
    expect((await find(id))?.pausedAt).toEqual(at);
    await act(() => store.setPaused(market, id, false, stamp));
    expect((await find(id))?.pausedAt).toBeNull();
    // Buyers may see it, so the table refuses the archive too.
    await expect(act(() => store.archive(market, id, stamp))).rejects.toThrow();
    await act(() => store.setPaused(market, id, true, stamp));
    await act(() => store.archive(market, id, stamp));
    expect(await find(id)).toBeNull();
    expect(await inUnit(() => store.lock(market, id))).toBeNull();
    await expect(inUnit(() => store.rename(market, id, 'X', stamp))).rejects.toThrow(/not locked/);
    expect((await versionAt(id, 2))?.kind).toBe('published');
  });

  it('names the library pictures of every version, once each, and keeps them', async () => {
    const id = await create('Pictures');
    const [first, second, tall] = [await image(), await image(), await image()];
    const pictured = (ref: string) =>
      slide({
        picture: {
          ref,
          alt: null,
          focus: { x: 50, y: 50 },
          // The phone picture is kept with the others (PR 2.2).
          phone: { ref: tall, focus: { x: 40, y: 20 } },
          languages: [{ language: 'fa', ref: second, alt: null }],
        },
      });
    await append(id, 1, { document: documentOf(pictured(first), pictured('ready-made')) });
    const { rows } = await sql.query<{ image_id: string }>(
      `SELECT image_id FROM storefront.slider_images WHERE slider_id = $1 AND version = 2`,
      [id],
    );
    expect(rows.map((row) => row.image_id).sort()).toEqual([first, second, tall].sort());
    // A picture of the other Market cannot be named, and the refused version is not kept.
    const foreign = await image(other);
    await expect(append(id, 2, { document: documentOf(pictured(foreign)) })).rejects.toThrow();
    expect(await versionAt(id, 3)).toBeNull();
    expect((await find(id))?.version).toBe(2);
  });

  it('holds 100 sliders, also when two are added at the same moment', async () => {
    await sql.query(
      `INSERT INTO storefront.sliders
         (id, market_id, tenant_id, name, slot, version, created_at, created_by, updated_at,
          updated_by, row_version)
       SELECT gen_random_uuid(), $1, $2, 'Slider ' || n, n, 1, now(), $3, now(), $3, 1
       FROM generate_series(1, ${SLIDER_LIMITS.sliders - 1}) AS n`,
      [market.marketId, market.tenantId, by],
    );
    const add = () => {
      const id = uuid7() as SliderId;
      return inUnit(() => store.create(market, { id, name: 'Last' }, version(1)));
    };
    const outcomes = await Promise.all([add(), add()]);
    expect(outcomes.filter((outcome) => outcome === 'created')).toHaveLength(1);
    expect(await add()).toBe('full');
    const sliders = await inUnit(() => store.list(market));
    expect(sliders).toHaveLength(SLIDER_LIMITS.sliders);
    // An archived slider frees its place.
    await inUnit(() => store.archive(market, sliders[0]!.id, stamp));
    expect(await add()).toBe('created');
  });

  it('keeps the Markets apart, in the reads and in the keys', async () => {
    const id = await create('Mine');
    expect(await inUnit(() => store.find(other, id), other)).toBeNull();
    expect(await inUnit(() => store.lock(other, id), other)).toBeNull();
    expect(await versionAt(id, 1, other)).toBeNull();
    await expect(inUnit(() => store.rename(other, id, 'X', stamp), other)).rejects.toThrow();
    await expect(
      sql.query(
        `INSERT INTO storefront.slider_versions
           (market_id, slider_id, version, tenant_id, kind, document, changed_at, changed_by)
         VALUES ($1, $2, 2, $3, 'draft', '{}', now(), $4)`,
        [other.marketId, id, other.tenantId, by],
      ),
    ).rejects.toThrow(/slider_versions_market_id_slider_id_fkey/);
    await expect(
      sql.query(
        `INSERT INTO storefront.slider_slide_states
           (market_id, slider_id, slide_id, tenant_id, changed_at, changed_by)
         VALUES ($1, $2, $2, $3, now(), $4)`,
        [other.marketId, id, other.tenantId, by],
      ),
    ).rejects.toThrow(/slider_slide_states_market_id_slider_id_fkey/);
  });

  it('answers a stored document that fails the checks as null, never served', async () => {
    const id = await create('Damaged');
    await sql.query(
      `INSERT INTO storefront.slider_versions
         (market_id, slider_id, version, tenant_id, kind, document, changed_at, changed_by)
       VALUES ($1, $2, 2, $3, 'published', $4::jsonb, now(), $5)`,
      [
        market.marketId,
        id,
        market.tenantId,
        JSON.stringify(documentOf(slide({ headline: '<script>' }))),
        by,
      ],
    );
    expect((await versionAt(id, 2))?.document).toBeNull();
  });

  describe('placements', () => {
    /** A page with one draft version. */
    const page = async (target = market) => {
      const [pageId, versionId] = [uuid7() as Id<'StorefrontPage'>, uuid7()] as const;
      await inUnit(async () => {
        await pages.insertPage(
          target,
          {
            id: pageId,
            kind: 'dynamic',
            systemKey: null,
            slug: `slider-${pageId.slice(-12)}-${(sequence += 1)}`,
            templateKey: 'campaign-landing',
            title: 'Sliders',
            seo: {},
            linked: null,
            startsAt: null,
            endsAt: null,
            archivedAt: null,
            archivedRedirect: null,
            createdAt: at,
            updatedAt: at,
          },
          by,
        );
        await pages.insertDraft(
          target,
          {
            id: versionId as Id<'StorefrontPageVersion'>,
            pageId,
            versionNo: 1,
            placements: {},
            layout: null,
            layoutRevision: 1,
          },
          stamp,
        );
      }, target);
      return { pageId, versionId: versionId as Id<'StorefrontPageVersion'> };
    };
    const row = (
      sliderId: SliderId,
      pageVersionId: Id<'StorefrontPageVersion'>,
      over: Partial<SliderPlacementRow> = {},
    ): SliderPlacementRow => ({
      sliderId,
      pageVersionId,
      versionState: 'draft',
      slotKey: 'main',
      placementId: 'pl-1',
      sortOrder: 0,
      enabled: true,
      ...over,
    });
    const placed = (id: SliderId, target = market) =>
      inUnit(() => store.isPlaced(target, id), target);

    it('replaces the rows of one page and tells which sliders a page holds', async () => {
      const [one, two] = [await create('One'), await create('Two')];
      const [first, second] = [await page(), await page()];
      const put = (target: typeof first, ...rows: SliderPlacementRow[]) =>
        inUnit(() => store.replacePlacements(market, target.pageId, rows));
      await put(
        first,
        row(one, first.versionId),
        row(two, first.versionId, { placementId: 'pl-2', sortOrder: 1, enabled: false }),
      );
      await put(second, row(one, second.versionId));
      expect([await placed(one), await placed(two), await placed(one, other)]).toEqual([
        true,
        true,
        false,
      ]);
      await put(first);
      expect([await placed(one), await placed(two)]).toEqual([true, false]);
      const found = await inUnit(() => store.findMany(market, [two, uuid7() as SliderId, one]));
      expect(found.map((slider) => slider.name)).toEqual(['Two', 'One']);
      expect(await inUnit(() => store.findMany(other, [one]), other)).toEqual([]);
    });

    it('answers the rows of one slider, the published ones first, up to the limit', async () => {
      const [one, two] = [await create('One'), await create('Two')];
      const [first, second] = [await page(), await page()];
      const put = (target: typeof first, ...rows: SliderPlacementRow[]) =>
        inUnit(() => store.replacePlacements(market, target.pageId, rows));
      await put(first, row(one, first.versionId), row(two, first.versionId, { placementId: 'b' }));
      await put(second, row(one, second.versionId, { versionState: 'published', enabled: false }));
      const rows = (limit: number, target = market) =>
        inUnit(() => store.placementsOf(target, one, limit), target);
      expect(await rows(10)).toEqual([
        {
          ...row(one, second.versionId, { versionState: 'published', enabled: false }),
          pageId: second.pageId,
        },
        { ...row(one, first.versionId), pageId: first.pageId },
      ]);
      expect((await rows(1)).map((found) => found.pageId)).toEqual([second.pageId]);
      expect(await rows(10, other)).toEqual([]);
    });

    it('tells which sliders a published page shows, and keeps what rang for each (PR 4.2)', async () => {
      const [shown, held, drafted] = [
        await create('Shown'),
        await create('Held'),
        await create('Draft'),
      ];
      const target = await page();
      await inUnit(() =>
        store.replacePlacements(market, target.pageId, [
          row(shown, target.versionId, { versionState: 'published' }),
          row(held, target.versionId, {
            versionState: 'published',
            placementId: 'pl-2',
            sortOrder: 1,
            enabled: false,
          }),
          row(drafted, target.versionId, { placementId: 'pl-3', sortOrder: 2 }),
        ]),
      );
      const ids = [shown, held, drafted];
      expect([...(await inUnit(() => store.shownOnPages(market, ids)))]).toEqual([shown]);
      expect((await inUnit(() => store.shownOnPages(other, ids), other)).size).toBe(0);

      expect((await inUnit(() => store.healthOf(market, ids))).size).toBe(0);
      const health = (keys: string[], alertCount: number) => ({
        rungKeys: keys,
        alertCount,
        checkedAt: at,
      });
      await inUnit(() => store.saveHealth(market, shown, health(['no-live-slide'], 1)));
      await inUnit(() => store.saveHealth(market, shown, health(['link-broken:a'], 2)));
      expect((await inUnit(() => store.healthOf(market, ids))).get(shown)).toEqual(
        health(['link-broken:a'], 2),
      );
      expect((await inUnit(() => store.healthOf(other, [shown]), other)).size).toBe(0);

      const write = (set: string) =>
        sql.query(`UPDATE storefront.slider_health SET ${set} WHERE slider_id = $1`, [shown]);
      await expect(write('alert_count = -1')).rejects.toThrow(/slider_health_alert_count_check/);
      await expect(write(`rung_keys = array_fill('k'::text, ARRAY[62])`)).rejects.toThrow(
        /slider_health_rung_keys_check/,
      );
      await expect(write(`slider_id = slider_id`)).rejects.toThrow(/permission denied/);
      await expect(
        sql.query(`DELETE FROM storefront.slider_health WHERE slider_id = $1`, [shown]),
      ).rejects.toThrow(/permission denied/);
    });

    it("refuses another Market's slider, another page's version and values out of range", async () => {
      const id = await create('Mine');
      const foreign = await create('Theirs', other);
      const [first, second] = [await page(), await page()];
      const put = (entry: SliderPlacementRow) =>
        inUnit(() => store.replacePlacements(market, first.pageId, [entry]));
      await expect(put(row(foreign, first.versionId))).rejects.toThrow();
      await expect(put(row(id, second.versionId))).rejects.toThrow();
      await expect(put(row(id, first.versionId, { slotKey: 'Main!' }))).rejects.toThrow();
      await expect(put(row(id, first.versionId, { sortOrder: 100 }))).rejects.toThrow();
      expect(await placed(id)).toBe(false);
    });

    it('makes an archive wait for the page that takes the slider', async () => {
      const id = await create('Race');
      const { pageId, versionId } = await page();
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const ready = new Promise<void>((resolve) => (locked = resolve));
      const taking = inUnit(async () => {
        await store.lock(market, id);
        locked();
        await held;
        await store.replacePlacements(market, pageId, [row(id, versionId)]);
      });
      await ready;
      const archive = inUnit(async () => {
        await store.lock(market, id);
        return store.isPlaced(market, id);
      });
      release();
      await taking;
      expect(await archive).toBe(true);
    });
  });

  it('refuses rows that break a table CHECK, a key or a grant', async () => {
    const id = await create('Checks');
    const insert = (over: Record<string, unknown>) => {
      const row = { version: 900, kind: 'draft', document: '{}', from: null, ...over };
      return sql.query(
        `INSERT INTO storefront.slider_versions
           (market_id, slider_id, version, tenant_id, kind, document, restored_from, changed_at, changed_by)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, now(), $8)`,
        [market.marketId, id, row.version, market.tenantId, row.kind, row.document, row.from, by],
      );
    };
    await expect(insert({ version: 0 })).rejects.toThrow(/slider_versions_version_check/);
    await expect(insert({ kind: 'live' })).rejects.toThrow(/slider_versions_kind_check/);
    await expect(insert({ document: '[]' })).rejects.toThrow(/slider_versions_document_check/);
    await expect(
      insert({ document: JSON.stringify({ slides: 'x'.repeat(140_000) }) }),
    ).rejects.toThrow(/slider_versions_document_check/);
    await expect(insert({ from: 900 })).rejects.toThrow(/slider_versions_restored_from_check/);
    await expect(insert({ from: 899 })).rejects.toThrow(/restored_from_fkey/);

    const update = (set: string) =>
      sql.query(`UPDATE storefront.sliders SET ${set} WHERE id = $1`, [id]);
    await expect(update(`name = ''`)).rejects.toThrow(/sliders_name_check/);
    await expect(update('published_version = 2')).rejects.toThrow(
      /sliders_published_version_check/,
    );
    await expect(update('version = 7, published_version = 5')).rejects.toThrow(
      /sliders_market_id_id_published_version_fkey/,
    );
    await expect(update('submitted_version = 1')).rejects.toThrow(/sliders_submitted_check/);
    await expect(update('paused_at = now()')).rejects.toThrow(/sliders_paused_check/);
    // The application role never moves a slider, changes a version or deletes either.
    await expect(update('slot = 2')).rejects.toThrow(/permission denied/);
    for (const statement of [
      `UPDATE storefront.slider_versions SET kind = 'published' WHERE slider_id = $1`,
      `DELETE FROM storefront.slider_versions WHERE slider_id = $1`,
      `DELETE FROM storefront.slider_images WHERE slider_id = $1`,
      `UPDATE storefront.slider_slide_states SET slide_id = slide_id WHERE slider_id = $1`,
      `DELETE FROM storefront.sliders WHERE id = $1`,
    ]) {
      await expect(sql.query(statement, [id])).rejects.toThrow(/permission denied/);
    }
  });
});
