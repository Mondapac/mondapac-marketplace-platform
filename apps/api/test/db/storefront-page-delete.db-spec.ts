import { randomBytes } from 'node:crypto';
import { ok as okResult, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import {
  addModule,
  createPage,
  deletePage,
  publishPage,
  updateSettings,
  type PageDetailView,
} from '../../src/modules/storefront/application/page-flow';
import {
  startPagePreview,
  type PagePreviewDependencies,
} from '../../src/modules/storefront/application/page-preview-flow';
import {
  cancelPageSchedule,
  schedulePage,
} from '../../src/modules/storefront/application/page-schedule-flow';
import {
  createShowcase,
  type ShowcaseDetailView,
} from '../../src/modules/storefront/application/showcase-flow';
import { PrismaPagePreviewRepository } from '../../src/modules/storefront/infrastructure/prisma-page-preview.repository';
import { PrismaPageScheduleRepository } from '../../src/modules/storefront/infrastructure/prisma-page-schedule.repository';
import { PrismaPageRepository } from '../../src/modules/storefront/infrastructure/prisma-page.repository';
import { PrismaShowcaseRepository } from '../../src/modules/storefront/infrastructure/prisma-showcase.repository';
import { PrismaSliderStore } from '../../src/modules/storefront/infrastructure/prisma-slider.store';
import { RandomPagePreviewTokens } from '../../src/modules/storefront/infrastructure/random-page-preview-tokens';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { RecordingOutbox } from '../support/catalog-tag-fakes';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The delete of a landing page that was never published, through the real unit of work and as the
// application role, in both Market fixtures: everything that hangs on the page goes with it, what
// buyers could have seen never does (also not by plain SQL), and a delete that races a publish or a
// preview link ends in one clean answer.

const T0 = Temporal.Instant.from('2026-12-24T02:00:00Z');
/** What the triggers that keep a row answer. */
const KEPT = '23001';

describe.each(TEST_MARKETS)('delete of a page in market %s (database)', (code) => {
  const market: MarketContext = marketOf(code);
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const zone = code === 'AU' ? 'Australia/Brisbane' : 'Europe/Berlin';
  let db: Persistence;
  let sql: Client;
  let deps: PagePreviewDependencies;
  const audited: string[] = [];

  const actorIn = (target: MarketContext): CallContext =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      `pdel-${target.marketId.toLowerCase()}-0001`,
    );
  const context = actorIn(market);

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    deps = {
      unitOfWork: db.unitOfWork,
      pages: new PrismaPageRepository(db.service),
      showcases: new PrismaShowcaseRepository(db.service),
      sliders: new PrismaSliderStore(db.service),
      schedules: new PrismaPageScheduleRepository(db.service),
      previews: new PrismaPagePreviewRepository(db.service),
      previewTokens: new RandomPagePreviewTokens(),
      previewSite: { originOf: () => 'https://www.example.test' },
      zones: { zoneOf: () => zone },
      claimTerms: {
        find: (_c: unknown, texts: readonly string[]) =>
          Promise.resolve(okResult(texts.map(() => false))),
      },
      blockedWords: { termsFor: () => [] },
      outbox: new RecordingOutbox(),
      audit: {
        record: (_c: unknown, entry: { action: string }) => {
          audited.push(entry.action);
          return Promise.resolve();
        },
      },
      ids,
      siteOffers: { describeMany: () => Promise.resolve(new Map()) },
      clock,
    } as unknown as PagePreviewDependencies;
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const value = <T>(result: Result<T, unknown>): T => {
    if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
    return result.value;
  };
  let n = 0;
  const slugOf = () => `gone-${code.toLowerCase()}-${(n += 1)}-${randomBytes(4).toString('hex')}`;
  const draftPage = async (slug = slugOf()) =>
    value<PageDetailView>(
      await createPage(deps, context, { templateKey: 'campaign-landing', title: 'Trial', slug }),
    );
  const publish = (page: PageDetailView) =>
    publishPage(deps, context, {
      page: page.id!,
      body: { versionNo: page.draft.versionNo, updatedAt: page.draft.updatedAt!.toString() },
    });
  const remove = (page: PageDetailView, by = context) => deletePage(deps, by, { page: page.id! });
  const preview = (page: PageDetailView) =>
    startPagePreview(deps, context, { page: page.id!, body: { version: 'draft' } });
  const schedule = async (page: PageDetailView) =>
    value<PageDetailView>(
      await schedulePage(
        deps,
        context,
        {
          page: page.id!,
          body: {
            versionNo: page.draft.versionNo,
            updatedAt: page.draft.updatedAt!.toString(),
            publishAt: clock
              .now()
              .add({ hours: 2 })
              .toZonedDateTimeISO(zone)
              .toPlainDateTime()
              .toString({ smallestUnit: 'minute' }),
          },
        },
        false,
      ),
    );
  /** How many rows of the page each table still holds. */
  const left = async (pageId: string) => {
    const counts: Record<string, number> = {};
    for (const [table, column] of [
      ['pages', 'id'],
      ['page_versions', 'page_id'],
      ['page_previews', 'page_id'],
      ['page_schedules', 'page_id'],
      ['redirects', 'page_id'],
      ['showcase_placements', 'page_id'],
      ['slider_placements', 'page_id'],
    ] as const) {
      const { rows } = await sql.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM storefront.${table} WHERE ${column} = $1`,
        [pageId],
      );
      counts[table] = rows[0]!.n;
    }
    return counts;
  };
  const sqlCode = (text: string, id: string) =>
    sql.query(text, [id]).then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );

  it('removes the page with its draft, preview link, cancelled schedule and showcase place', async () => {
    const slug = slugOf();
    const page = await draftPage(slug);
    const showcase = value<ShowcaseDetailView>(
      await createShowcase(deps, context, { internalName: 'Trial shelf', content: 'product' }),
    );
    const withShowcase = value<PageDetailView>(
      await addModule(deps, context, {
        page: page.id!,
        slot: 'main',
        body: { module: 'showcase', config: { showcaseId: showcase.id } },
      }),
    );
    value(await preview(withShowcase));
    const waiting = await schedule(withShowcase);
    expect(await remove(page)).toEqual({ ok: false, error: { code: 'storefront.page-scheduled' } });
    value(
      await cancelPageSchedule(deps, context, {
        page: page.id!,
        schedule: waiting.schedule!.id,
      }),
    );
    expect(await left(page.id!)).toMatchObject({
      pages: 1,
      page_versions: 1,
      page_previews: 1,
      page_schedules: 1,
      showcase_placements: 1,
    });

    value(await remove(page));
    expect(Object.values(await left(page.id!)).every((count) => count === 0)).toBe(true);
    expect(audited.at(-1)).toBe('storefront.page.delete');
    // The address is free again.
    expect((await draftPage(slug)).slug).toBe(slug);
  });

  it('keeps a page that was published, and never finds one of another Market', async () => {
    const page = await draftPage();
    expect(await remove(page, actorIn(marketOf(otherMarketOf(code))))).toEqual({
      ok: false,
      error: { code: 'storefront.page-not-found' },
    });
    value(await publish(page));
    expect(await remove(page)).toEqual({ ok: false, error: { code: 'storefront.page-published' } });
    expect(await left(page.id!)).toMatchObject({ pages: 1, page_versions: 1 });
  });

  it('refuses in the database what the application never asks: seen versions, system pages, active schedules', async () => {
    const published = await draftPage();
    value(await publish(published));
    const drop = (table: string, column = 'id') =>
      `DELETE FROM storefront.${table} WHERE ${column} = $1`;
    expect(await sqlCode(drop('page_versions', 'page_id'), published.id!)).toBe(KEPT);

    const system = value<PageDetailView>(
      await updateSettings(deps, context, { page: 'offers', body: { title: 'Offers' } }),
    );
    expect(await sqlCode(drop('pages'), system.id!)).toBe(KEPT);

    const scheduled = await draftPage();
    await schedule(scheduled);
    expect(await sqlCode(drop('page_schedules', 'page_id'), scheduled.id!)).toBe(KEPT);
  });

  it('gives a publish and a delete at the same moment one winner', async () => {
    for (let round = 0; round < 6; round += 1) {
      const page = await draftPage();
      const [published, deleted] = await Promise.all([publish(page), remove(page)]);
      expect(published.ok).not.toBe(deleted.ok);
      if (published.ok) {
        expect(deleted).toEqual({ ok: false, error: { code: 'storefront.page-published' } });
        expect(await left(page.id!)).toMatchObject({ pages: 1, page_versions: 1 });
      } else {
        expect(published.error).toEqual({ code: 'storefront.page-not-found' });
        expect(await left(page.id!)).toMatchObject({ pages: 0, page_versions: 0 });
      }
    }
  });

  it('deletes the page also when a preview link or an edit comes at the same moment', async () => {
    for (let round = 0; round < 6; round += 1) {
      const page = await draftPage();
      const [link, edit, deleted] = await Promise.all([
        preview(page),
        updateSettings(deps, context, {
          page: page.id!,
          body: { title: 'Trial two', slug: page.slug },
        }),
        remove(page),
      ]);
      expect(deleted.ok).toBe(true);
      for (const other of [link, edit]) {
        if (!other.ok) expect(other.error).toEqual({ code: 'storefront.page-not-found' });
      }
      expect(await left(page.id!)).toMatchObject({ pages: 0, page_versions: 0, page_previews: 0 });
    }
  });
});
