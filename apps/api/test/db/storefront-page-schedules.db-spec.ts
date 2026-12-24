import { ok as okResult, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import {
  addModule,
  createPage,
  publishPage,
  viewPage,
  type PageDetailView,
} from '../../src/modules/storefront/application/page-flow';
import {
  cancelPageSchedule,
  runPageSchedules,
  schedulePage,
} from '../../src/modules/storefront/application/page-schedule-flow';
import {
  archiveShowcase,
  createShowcase,
  type ShowcaseDetailView,
} from '../../src/modules/storefront/application/showcase-flow';
import type { StorefrontDependencies } from '../../src/modules/storefront/application/storefront-dependencies';
import { PrismaPageScheduleRepository } from '../../src/modules/storefront/infrastructure/prisma-page-schedule.repository';
import { PrismaPageRepository } from '../../src/modules/storefront/infrastructure/prisma-page.repository';
import { PrismaSliderStore } from '../../src/modules/storefront/infrastructure/prisma-slider.store';
import { PrismaShowcaseRepository } from '../../src/modules/storefront/infrastructure/prisma-showcase.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { RecordingOutbox } from '../support/catalog-tag-fakes';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';

// Scheduled publish with automatic return through the real unit of work and the real tables, in
// both Market fixtures (page editor PR 4.1, design v5 section 8): the frozen content goes up as a
// new version while the changed draft stays, the return puts the earlier content back as another
// new version, a second run finds nothing due, and the table keeps one active schedule per page.
//
// Each fixture runs in a Market of its own: a run takes every due schedule of its Market, and the
// spec files share the database (storefront-page-delete.db-spec.ts leaves one waiting).

const T0 = Temporal.Instant.from('2026-12-23T02:00:00Z');
const OWN_MARKET: Readonly<Record<(typeof TEST_MARKETS)[number], string>> = { AU: 'YA', ZZ: 'YB' };

describe.each(TEST_MARKETS)('page schedules, fixture %s (database)', (code) => {
  const market: MarketContext = marketOf(OWN_MARKET[code]);
  const start = T0.add({ hours: TEST_MARKETS.indexOf(code) * 24 });
  const clock = new FixedClock(start);
  const ids = new UuidV7IdGenerator(clock);
  const zone = code === 'AU' ? 'Australia/Brisbane' : 'Europe/Berlin';
  const local = (instant: Temporal.Instant) =>
    instant.toZonedDateTimeISO(zone).toPlainDateTime().toString({ smallestUnit: 'minute' });
  let db: Persistence;
  let deps: StorefrontDependencies;
  let outbox: RecordingOutbox;

  const context: CallContext = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    `sched-${code.toLowerCase()}-0001`,
  );
  const system = testCallContext(market, 'system', `sched-${code.toLowerCase()}-0002`);

  beforeAll(() => {
    db = createPersistence();
    outbox = new RecordingOutbox();
    deps = {
      unitOfWork: db.unitOfWork,
      pages: new PrismaPageRepository(db.service),
      showcases: new PrismaShowcaseRepository(db.service),
      sliders: new PrismaSliderStore(db.service),
      siteTargets: undefined as never,
      brands: undefined as never,
      schedules: new PrismaPageScheduleRepository(db.service),
      zones: { zoneOf: () => zone },
      claimTerms: { find: (_c, texts) => Promise.resolve(okResult(texts.map(() => false))) },
      slides: undefined as never,
      popups: undefined as never,
      targets: undefined as never,
      areas: undefined as never,
      offers: undefined as never,
      terms: undefined as never,
      links: undefined as never,
      blockedWords: { termsFor: () => [] },
      slideImages: undefined as never,
      imageProcessor: undefined as never,
      objectStore: undefined as never,
      stepUp: undefined as never,
      outbox,
      pageTranslations: undefined as never,
      audit: { record: () => Promise.resolve() },
      ids,
      siteOffers: { describeMany: () => Promise.resolve(new Map()) },
      clock,
    };
  });
  afterEach(() => clock.set(start));
  afterAll(async () => {
    await db.close();
  });

  const value = <T>(result: { ok: boolean } & ({ value: T } | { error: unknown })): T => {
    if (!result.ok) {
      throw new Error(`refused: ${JSON.stringify((result as { error: unknown }).error)}`);
    }
    return (result as { value: T }).value;
  };
  const shelf = { module: 'product-shelf', config: { source: { kind: 'bestsellers' }, limit: 6 } };
  let n = 0;
  /** A landing page with one published version and a changed draft on top. */
  const livePage = async () => {
    const page = value<PageDetailView>(
      await createPage(deps, context, {
        templateKey: 'campaign-landing',
        title: 'Eid specials',
        slug: `eid-${code.toLowerCase()}-${(n += 1)}-${Date.now().toString(36)}`,
      }),
    );
    const draft = value<PageDetailView>(
      await addModule(deps, context, { page: page.id!, slot: 'main', body: shelf }),
    );
    value(
      await publishPage(deps, context, {
        page: page.id!,
        body: { versionNo: draft.draft.versionNo, updatedAt: draft.draft.updatedAt!.toString() },
      }),
    );
    clock.set(clock.now().add({ seconds: 1 }));
    return value<PageDetailView>(
      await addModule(deps, context, { page: page.id!, slot: 'main', body: shelf }),
    );
  };
  const detail = async (pageId: string) =>
    value<PageDetailView>(await viewPage(deps, context, { page: pageId }));
  const schedule = (page: PageDetailView, times: Record<string, unknown>) =>
    schedulePage(
      deps,
      context,
      {
        page: page.id!,
        body: {
          versionNo: page.draft.versionNo,
          updatedAt: page.draft.updatedAt!.toString(),
          ...times,
        },
      },
      false,
    );
  const run = async () => value(await runPageSchedules(deps, system));

  it('publishes the frozen copy, keeps the changed draft, then puts the earlier content back', async () => {
    const page = await livePage();
    const liveBefore = page.published!.placements.main!.length;
    const at = clock.now().add({ hours: 1 });
    const back = at.add({ hours: 1 });
    value(await schedule(page, { publishAt: local(at), revertAt: local(back) }));
    // The draft changes after the freeze: not part of what goes live.
    clock.set(clock.now().add({ minutes: 1 }));
    value(await addModule(deps, context, { page: page.id!, slot: 'main', body: shelf }));

    // A landing page's words go to translation when the scheduled publish makes them live (5.1).
    const sent = () =>
      outbox.appended.filter((event) => event.type === 'storefront.info-page-published.v1');
    const before = sent().length;
    clock.set(at);
    expect(await run()).toEqual({ published: 1, returned: 0, skipped: 0, failed: 0 });
    expect(await run()).toEqual({ published: 0, returned: 0, skipped: 0, failed: 0 });
    expect(sent()).toHaveLength(before + 1);
    expect(sent().at(-1)!.aggregateId).toBe(page.id);
    const live = await detail(page.id!);
    expect(live.published!.placements.main).toHaveLength(liveBefore + 1);
    expect(live.draft.placements.main).toHaveLength(liveBefore + 2);
    expect(live.schedule).toMatchObject({ state: 'live' });

    clock.set(back);
    expect(await run()).toEqual({ published: 0, returned: 1, skipped: 0, failed: 0 });
    // The automatic return publishes a version too, so its texts are synced again.
    expect(sent()).toHaveLength(before + 2);
    const after = await detail(page.id!);
    expect(after.published!.placements.main).toHaveLength(liveBefore);
    expect(after.published!.versionNo).toBeGreaterThan(live.published!.versionNo);
    expect(after.draft.placements.main).toHaveLength(liveBefore + 2);
    expect(after.schedule).toBeNull();
  });

  it('keeps one active schedule per page, and a cancelled one frees the page', async () => {
    const page = await livePage();
    const at = local(clock.now().add({ hours: 2 }));
    const first = value<PageDetailView>(await schedule(page, { publishAt: at }));
    expect(await schedule(page, { publishAt: at })).toEqual({
      ok: false,
      error: { code: 'storefront.page-already-scheduled' },
    });
    // The partial unique index holds even past the use case.
    const row = first.schedule!;
    await expect(
      db.unitOfWork.run(market, async () => {
        const stored = (await deps.schedules!.findActive(market, page.id!))!;
        await deps.schedules!.insert(market, {
          ...stored,
          id: ids.next<'StorefrontPageSchedule'>(),
        });
        return okResult(null);
      }),
    ).rejects.toThrow();
    value(await cancelPageSchedule(deps, context, { page: page.id!, schedule: row.id }));
    value(await schedule(page, { publishAt: at }));
  });

  it('refuses at run time when a check fails now, rolling the step back', async () => {
    const page = await livePage();
    const showcase = value<ShowcaseDetailView>(
      await createShowcase(deps, context, { internalName: 'Eid gifts', content: 'product' }),
    );
    const draft = value<PageDetailView>(
      await addModule(deps, context, {
        page: page.id!,
        slot: 'main',
        body: { module: 'showcase', config: { showcaseId: showcase.id } },
      }),
    );
    const at = clock.now().add({ hours: 1 });
    value(await schedule(draft, { publishAt: local(at) }));
    const liveBefore = (await detail(page.id!)).published!.versionNo;
    // The showcase is archived after the schedule: the publish refuses, nothing goes live, and
    // the schedule records the refusal.
    value(await archiveShowcase(deps, context, { showcase: showcase.id }));
    clock.set(at);
    const report = await run();
    expect(report.published).toBe(0);
    expect(report.failed).toBe(1);
    expect((await detail(page.id!)).published!.versionNo).toBe(liveBefore);
    expect((await detail(page.id!)).schedule).toBeNull();
    expect(
      outbox.appended
        .filter((event) => event.type === 'storefront.page-schedule-alert.v1')
        .map((event) => (event.payload as { alert: string }).alert),
    ).toContain('publish-failed');
  });
});
