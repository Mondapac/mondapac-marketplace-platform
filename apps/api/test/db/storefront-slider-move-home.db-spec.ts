import { ok as okResult, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import {
  addModule,
  publishPage,
  updateModule,
  viewPage,
  type PageDetailView,
} from '../../src/modules/storefront/application/page-flow';
import {
  runPageSchedules,
  schedulePage,
} from '../../src/modules/storefront/application/page-schedule-flow';
import { targetKey } from '../../src/modules/storefront/application/ports/slide-targets';
import {
  approveSlide,
  submitSlide,
} from '../../src/modules/storefront/application/slide-approval-flow';
import { createSlide } from '../../src/modules/storefront/application/slide-flow';
import {
  moveSlidesToSliders,
  NOT_PLACED_NAME,
} from '../../src/modules/storefront/application/slider/move-slides-flow';
import type { StorefrontDependencies } from '../../src/modules/storefront/application/storefront-dependencies';
import { PrismaPageScheduleRepository } from '../../src/modules/storefront/infrastructure/prisma-page-schedule.repository';
import { PrismaPageRepository } from '../../src/modules/storefront/infrastructure/prisma-page.repository';
import { PrismaShowcaseRepository } from '../../src/modules/storefront/infrastructure/prisma-showcase.repository';
import { PrismaSlideRepository } from '../../src/modules/storefront/infrastructure/prisma-slide.repository';
import { PrismaSliderStore } from '../../src/modules/storefront/infrastructure/prisma-slider.store';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { RecordingOutbox } from '../support/catalog-tag-fakes';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';

// The move of today's slides (slider PR 1.4) against home pages the first spec does not build, in
// both Market fixtures, through the real tables: a full Top (the stand-in banner gives its place to
// Home top), a Top that cannot take it (the move still happens and Home top waits in the library
// under a name that says so, instead of failing every hour), and a home schedule frozen before the
// move (its publish gets Home top first; a return planned before the move is skipped).
//
// Each case runs in a Market of its own: the move is once per Market and the home page is one per
// Market, while every spec file shares the database.

const T0 = Temporal.Instant.from('2026-12-23T04:00:00Z');

type Placements = PageDetailView['draft']['placements'];
type Entry = Placements[string][number];

/** One Market's storefront over the real tables, with an admin and the system actor. */
function storefront(marketId: string) {
  const market: MarketContext = marketOf(marketId);
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  let db: Persistence | null = null;
  let deps: StorefrontDependencies | null = null;
  const admin: CallContext = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    `move-home-${marketId.toLowerCase()}-0001`,
  );
  const system = testCallContext(market, 'system', `move-home-${marketId.toLowerCase()}-0002`);
  const value = <T>(result: { ok: boolean } & ({ value: T } | { error: unknown })): T => {
    if (!result.ok) {
      throw new Error(`refused: ${JSON.stringify((result as { error: unknown }).error)}`);
    }
    return (result as { value: T }).value;
  };
  const self = {
    market,
    clock,
    admin,
    system,
    value,
    open() {
      db = createPersistence();
      deps = {
        unitOfWork: db.unitOfWork,
        pages: new PrismaPageRepository(db.service),
        showcases: new PrismaShowcaseRepository(db.service),
        sliders: new PrismaSliderStore(db.service),
        siteTargets: undefined as never,
        brands: undefined as never,
        schedules: new PrismaPageScheduleRepository(db.service),
        zones: { zoneOf: () => 'UTC' },
        claimTerms: { find: (_c, texts) => Promise.resolve(okResult(texts.map(() => false))) },
        slides: new PrismaSlideRepository(db.service),
        popups: undefined as never,
        targets: { live: (_c, targets) => Promise.resolve(new Set(targets.map(targetKey))) },
        areas: undefined as never,
        offers: undefined as never,
        siteOffers: undefined as never,
        terms: undefined as never,
        links: undefined as never,
        blockedWords: { termsFor: () => [] },
        slideImages: undefined as never,
        imageProcessor: undefined as never,
        objectStore: undefined as never,
        stepUp: undefined as never,
        outbox: new RecordingOutbox(),
        pageTranslations: undefined as never,
        audit: { record: () => Promise.resolve() },
        ids,
        clock,
      };
    },
    close: () => db?.close(),
    get deps(): StorefrontDependencies {
      return deps!;
    },
    home: async () => value<PageDetailView>(await viewPage(deps!, admin, { page: 'home' })),
    banner: (title: string, slot = 'top') =>
      addModule(deps!, admin, {
        page: 'home',
        slot,
        body: {
          module: 'banner',
          config: {
            title,
            image: { ref: 'meat', alt: 'Lamb on a board' },
            href: '/offers',
            ctaLabel: 'See offers',
          },
        },
      }),
    publish: async () => {
      const draft = await self.home();
      return value<PageDetailView>(
        await publishPage(deps!, admin, {
          page: draft.id!,
          body: { versionNo: draft.draft.versionNo, updatedAt: draft.draft.updatedAt!.toString() },
        }),
      );
    },
    move: async () => value(await moveSlidesToSliders(deps!, system)),
    sliders: () =>
      db!.unitOfWork
        .run(market, async () => okResult(await deps!.sliders.list(market)))
        .then((read) => (read.ok ? read.value : [])),
    at: (hours: number) => clock.set(T0.add({ hours })),
  };
  return self;
}

/** What Top shows: a module's kind, whether it is on, and its slider or banner title. */
const topOf = (placements: Placements) =>
  (placements.top ?? []).map((entry: Entry) =>
    entry.module === 'slider'
      ? `slider ${String(entry.config.sliderId)}`
      : `${entry.module} ${String((entry.config as { title?: string }).title)}${entry.enabled ? '' : ' (off)'}`,
  );

const MARKETS: Readonly<Record<string, readonly [string, string, string, string, string]>> = {
  AU: ['YP', 'YR', 'YT', 'YV', 'YX'],
  ZZ: ['YQ', 'YS', 'YU', 'YW', 'YY'],
};

describe.each(TEST_MARKETS)(
  'move of today\u2019s slides onto a home page, fixture %s (database)',
  (code) => {
    const [fullId, blockedId, scheduledId, returnId, draftId] = MARKETS[code] ?? MARKETS.AU!;
    const full = storefront(fullId);
    const blocked = storefront(blockedId);
    const scheduled = storefront(scheduledId);
    const returning = storefront(returnId);
    const drafted = storefront(draftId);
    const all = [full, blocked, scheduled, returning, drafted];
    beforeAll(() => all.forEach((one) => one.open()));
    afterAll(async () => {
      for (const one of all) await one.close();
    });

    it('gives the stand-in banner\u2019s place to Home top when Top is full', async () => {
      const { value } = full;
      for (const title of ['Eid specials', 'Two', 'Three', 'Four', 'Five']) {
        value(await full.banner(title));
      }
      await full.publish();
      full.at(1);
      const report = await full.move();
      expect(report).toMatchObject({ moved: true, home: 'published', notPlaced: null });
      const homeTop = (await full.sliders()).find((slider) => slider.name === 'Home top')!;
      // The banner lives on as Home top's fallback slide; the other four stay where they were.
      expect(topOf((await full.home()).published!.placements)).toEqual([
        `slider ${homeTop.id}`,
        'banner Two',
        'banner Three',
        'banner Four',
        'banner Five',
      ]);
    });

    it('still moves when the home page cannot take Home top, and names it for an admin', async () => {
      const { value } = blocked;
      // Top holds five banners an admin switched off; the banner buyers see is in Main.
      for (const title of ['One', 'Two', 'Three', 'Four', 'Five'])
        value(await blocked.banner(title));
      value(await blocked.banner('Eid specials', 'main'));
      for (const entry of (await blocked.home()).draft.placements.top ?? []) {
        value(
          await updateModule(blocked.deps, blocked.admin, {
            page: 'home',
            slot: 'top',
            placementId: entry.id,
            body: { enabled: false, revision: entry.revision },
          }),
        );
      }
      const before = await blocked.publish();
      blocked.at(1);
      expect(await blocked.move()).toMatchObject({
        moved: true,
        sliders: 1,
        home: 'none',
        notPlaced: 'storefront.slot-full',
      });
      // Nothing on the page changed, and the library says where Home top is.
      const after = await blocked.home();
      expect(after.published!.versionNo).toBe(before.published!.versionNo);
      expect(topOf(after.published!.placements)).toEqual(topOf(before.published!.placements));
      expect((await blocked.sliders()).map((slider) => slider.name)).toEqual([NOT_PLACED_NAME]);
      // The move is recorded: the next hour changes nothing.
      blocked.at(2);
      expect(await blocked.move()).toMatchObject({ moved: false });
    });

    it('names Home top for an admin when an unpublished home draft has no room for it', async () => {
      const { value } = drafted;
      for (const title of ['One', 'Two', 'Three', 'Four', 'Five'])
        value(await drafted.banner(title));
      // A live slide of today's home slider: Home top is made from it.
      const slide = value<{ id: string }>(
        await createSlide(drafted.deps, drafted.admin, {
          kind: 'announcement',
          internalName: 'Free delivery',
          content: { title: 'Free delivery over $80', textTone: 'dark' },
          startsAt: T0.subtract({ hours: 1 }).toString(),
          endsAt: T0.add({ hours: 24 * 30 }).toString(),
          placements: [{ position: 'home.hero' }],
        }),
      );
      value(await submitSlide(drafted.deps, drafted.admin, { slide: slide.id }));
      value(
        await approveSlide(drafted.deps, drafted.admin, {
          slide: slide.id,
          body: { versionNo: 1 },
        }),
      );
      for (const entry of (await drafted.home()).draft.placements.top ?? []) {
        value(
          await updateModule(drafted.deps, drafted.admin, {
            page: 'home',
            slot: 'top',
            placementId: entry.id,
            body: { enabled: false, revision: entry.revision },
          }),
        );
      }
      const before = await drafted.home();
      drafted.at(1);
      expect(await drafted.move()).toMatchObject({
        moved: true,
        home: 'none',
        notPlaced: 'storefront.slot-full',
      });
      expect((await drafted.sliders()).map((slider) => slider.name)).toEqual([NOT_PLACED_NAME]);
      const after = await drafted.home();
      expect(after.published).toBeNull();
      expect(topOf(after.draft.placements)).toEqual(topOf(before.draft.placements));
    });

    it('puts Home top first into a scheduled publish frozen before the move', async () => {
      const { value, deps, admin } = scheduled;
      value(await scheduled.banner('Eid specials'));
      await scheduled.publish();
      value(await scheduled.banner('Weekend deals'));
      const draft = await scheduled.home();
      const local = (hours: number) =>
        T0.add({ hours })
          .toZonedDateTimeISO('UTC')
          .toPlainDateTime()
          .toString({ smallestUnit: 'minute' });
      value(
        await schedulePage(
          deps,
          admin,
          {
            page: draft.id!,
            body: {
              versionNo: draft.draft.versionNo,
              updatedAt: draft.draft.updatedAt!.toString(),
              publishAt: local(3),
            },
          },
          false,
        ),
      );
      scheduled.at(1);
      await scheduled.move();
      const homeTop = (await scheduled.sliders()).find((slider) => slider.name === 'Home top')!;
      scheduled.at(3);
      expect(value(await runPageSchedules(deps, scheduled.system))).toMatchObject({ published: 1 });
      // The frozen content had no Home top: it goes up with Home top first and the old banner off.
      expect(topOf((await scheduled.home()).published!.placements)).toEqual([
        `slider ${homeTop.id}`,
        'banner Eid specials (off)',
        'banner Weekend deals',
      ]);
    });

    it('skips a return planned before the move: another version is live', async () => {
      const { value, deps, admin } = returning;
      value(await returning.banner('Eid specials'));
      await returning.publish();
      value(await returning.banner('Weekend deals'));
      const draft = await returning.home();
      const local = (hours: number) =>
        T0.add({ hours })
          .toZonedDateTimeISO('UTC')
          .toPlainDateTime()
          .toString({ smallestUnit: 'minute' });
      value(
        await schedulePage(
          deps,
          admin,
          {
            page: draft.id!,
            body: {
              versionNo: draft.draft.versionNo,
              updatedAt: draft.draft.updatedAt!.toString(),
              publishAt: local(1),
              revertAt: local(5),
            },
          },
          false,
        ),
      );
      returning.at(1);
      expect(value(await runPageSchedules(deps, returning.system))).toMatchObject({ published: 1 });
      returning.at(2);
      expect(await returning.move()).toMatchObject({ moved: true, home: 'published' });
      const moved = (await returning.home()).published!;
      returning.at(5);
      expect(value(await runPageSchedules(deps, returning.system))).toMatchObject({
        returned: 0,
        skipped: 1,
      });
      // The move's version stays live, Home top first.
      expect((await returning.home()).published!.versionNo).toBe(moved.versionNo);
    });
  },
);
