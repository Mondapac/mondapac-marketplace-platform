import { ok as okResult, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import {
  addModule,
  publishPage,
  restoreVersion,
  viewPage,
  type PageDetailView,
} from '../../src/modules/storefront/application/page-flow';
import { targetKey } from '../../src/modules/storefront/application/ports/slide-targets';
import { sliderVersionKey } from '../../src/modules/storefront/application/ports/slider.store';
import {
  approveSlide,
  pauseSlide,
  submitSlide,
} from '../../src/modules/storefront/application/slide-approval-flow';
import { createSlide, updateSlideDraft } from '../../src/modules/storefront/application/slide-flow';
import { moveSlidesToSliders } from '../../src/modules/storefront/application/slider/move-slides-flow';
import type { StorefrontDependencies } from '../../src/modules/storefront/application/storefront-dependencies';
import type { SliderDocument } from '../../src/modules/storefront/domain/sliders';
import { PrismaPageRepository } from '../../src/modules/storefront/infrastructure/prisma-page.repository';
import { PrismaSlideImageStore } from '../../src/modules/storefront/infrastructure/prisma-slide-image.store';
import { PrismaSlideRepository } from '../../src/modules/storefront/infrastructure/prisma-slide.repository';
import { PrismaShowcaseRepository } from '../../src/modules/storefront/infrastructure/prisma-showcase.repository';
import { PrismaSliderStore } from '../../src/modules/storefront/infrastructure/prisma-slider.store';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { RecordingOutbox } from '../support/catalog-tag-fakes';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';

// The move of today's slides into sliders (slider PR 1.4) through the real unit of work and the
// real tables, in both Market fixtures: the slides of each position become one slider, Home top
// goes first into the published home page and its draft with the old banner switched off and
// carried over as the fallback slide, the old tables are left exactly as they were (the release
// before this one still reads them), a second run changes nothing, and a restore of a home version
// from before the move puts Home top back.
//
// The move runs once per Market and the home page is one per Market, while every spec file shares
// the database: each fixture runs in a Market of its own that no other spec uses.

const T0 = Temporal.Instant.from('2026-12-23T03:00:00Z');
const OWN_MARKET: Readonly<Record<string, string>> = { AU: 'YM', ZZ: 'YN' };

describe.each(TEST_MARKETS)('move of today\u2019s slides in market %s (database)', (code) => {
  const market: MarketContext = marketOf(OWN_MARKET[code] ?? `Y${code.slice(0, 1)}`);
  const start = T0.add({ hours: TEST_MARKETS.indexOf(code) * 24 });
  const clock = new FixedClock(start);
  const ids = new UuidV7IdGenerator(clock);
  const later = (hours: number) => start.add({ hours });
  let db: Persistence;
  let deps: StorefrontDependencies;
  let slides: PrismaSlideRepository;
  let sliders: PrismaSliderStore;
  const recorded: string[] = [];

  const admin: CallContext = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    `move-${code.toLowerCase()}-0001`,
  );
  const system = testCallContext(market, 'system', `move-${code.toLowerCase()}-0002`);
  const categoryId = ids.next<'Category'>();

  beforeAll(() => {
    db = createPersistence();
    slides = new PrismaSlideRepository(db.service);
    sliders = new PrismaSliderStore(db.service);
    deps = {
      unitOfWork: db.unitOfWork,
      pages: new PrismaPageRepository(db.service),
      showcases: new PrismaShowcaseRepository(db.service),
      sliders,
      // The banner's address is a site page: no owner is asked.
      siteTargets: undefined as never,
      brands: undefined as never,
      schedules: undefined,
      zones: { zoneOf: () => 'UTC' },
      claimTerms: { find: (_c, texts) => Promise.resolve(okResult(texts.map(() => false))) },
      slides,
      popups: undefined as never,
      // Facades are covered by their own specs; here every link target is live.
      targets: { live: (_c, targets) => Promise.resolve(new Set(targets.map(targetKey))) },
      areas: undefined as never,
      offers: undefined as never,
      // No slide of the move follows an offer (slider PR 1.5).
      siteOffers: undefined as never,
      terms: undefined as never,
      links: undefined as never,
      blockedWords: { termsFor: () => [] },
      slideImages: new PrismaSlideImageStore(db.service),
      imageProcessor: undefined as never,
      objectStore: undefined as never,
      stepUp: undefined as never,
      outbox: new RecordingOutbox(),
      pageTranslations: undefined as never,
      audit: {
        record: (_c, entry) => {
          recorded.push(entry.action);
          return Promise.resolve();
        },
      },
      ids,
      clock,
    };
  });
  afterAll(async () => {
    await db.close();
  });

  const value = <T>(result: { ok: boolean } & ({ value: T } | { error: unknown })): T => {
    if (!result.ok) {
      throw new Error(`refused: ${JSON.stringify((result as { error: unknown }).error)}`);
    }
    return (result as { value: T }).value;
  };
  const inUnit = async <T>(work: () => Promise<T>): Promise<T> =>
    value(await db.unitOfWork.run<T, never>(market, async () => okResult(await work())));

  /** An old slide: created, and (unless `approve` is false) submitted and approved. */
  /** A slide's draft fields; a new slide also names its kind, which a later draft keeps. */
  const draftBody = (title: string, position: string) => ({
    internalName: title,
    content: { title, textTone: 'dark', link: { type: 'category', id: categoryId } },
    startsAt: start.subtract({ hours: 1 }).toString(),
    endsAt: later(24 * 30).toString(),
    placements: [{ position }],
  });
  const slideBody = (title: string, position: string) => ({
    kind: 'link',
    ...draftBody(title, position),
  });
  const oldSlide = async (title: string, position: string, approve = true) => {
    const created = value<{ id: Id<'StorefrontSlide'> }>(
      await createSlide(deps, admin, slideBody(title, position)),
    );
    if (approve) {
      value(await submitSlide(deps, admin, { slide: created.id }));
      value(await approveSlide(deps, admin, { slide: created.id, body: { versionNo: 1 } }));
    }
    return created.id;
  };
  const home = async () => value<PageDetailView>(await viewPage(deps, admin, { page: 'home' }));
  const topOf = (placements: PageDetailView['draft']['placements']) =>
    (placements.top ?? []).map((entry) => ({
      module: entry.module,
      enabled: entry.enabled,
      config:
        entry.module === 'slider'
          ? entry.config
          : { title: (entry.config as { title?: string }).title },
    }));
  const banner = (title: string) => ({
    module: 'banner',
    config: {
      title,
      subtitle: 'Fresh for the holidays',
      image: { ref: 'meat', alt: 'Lamb on a board' },
      href: '/offers',
      ctaLabel: 'See offers',
    },
  });

  it('moves the slides once: Home top first on the home page, the banner off, old tables kept', async () => {
    // The home page: a published banner in Top, and a draft with one more module on top of it.
    await addModule(deps, admin, { page: 'home', slot: 'top', body: banner('Eid specials') });
    const draft = await home();
    value(
      await publishPage(deps, admin, {
        page: draft.id!,
        body: { versionNo: draft.draft.versionNo, updatedAt: draft.draft.updatedAt!.toString() },
      }),
    );
    clock.set(later(1));
    value(
      await addModule(deps, admin, { page: 'home', slot: 'top', body: banner('Free delivery') }),
    );

    // Today's slides: two live on the home slider, one paused, one waiting as a draft, one in
    // the cart, and a live one whose newer draft waits for approval.
    const first = await oldSlide('Lamb for Eid', 'home.hero');
    const second = await oldSlide('Dates and sweets', 'home.hero');
    const paused = await oldSlide('Paused lamb', 'home.hero');
    value(await pauseSlide(deps, admin, { slide: paused }));
    const waiting = await oldSlide('Not yet approved', 'home.hero', false);
    const edited = await oldSlide('Old words', 'home.hero');
    value(
      await updateSlideDraft(deps, admin, {
        slide: edited,
        body: draftBody('New words', 'home.hero'),
      }),
    );
    const cart = await oldSlide('Free delivery over $80', 'cart.below-lines');
    const before = await inUnit(() => slides.listSlides(market, 100));
    clock.set(later(2));

    const report = value(await moveSlidesToSliders(deps, system));
    expect(report).toEqual({
      moved: true,
      sliders: 2,
      slides: 7,
      skipped: 0,
      home: 'published',
      notPlaced: null,
    });

    const made = await inUnit(() => sliders.list(market));
    const homeTop = made.find((slider) => slider.name === 'Home top')!;
    const cartSlider = made.find((slider) => slider.name === 'Cart (from Slides)')!;
    expect(made.map((slider) => slider.name).sort()).toEqual(['Cart (from Slides)', 'Home top']);
    // Published: the live slides and the banner's fallback slide; the paused one is switched off.
    expect(homeTop.publishedVersion).toBe(2);
    expect(homeTop.version).toBe(3);
    const documents = await inUnit(() =>
      sliders.versions(market, [
        { sliderId: homeTop.id, version: 2 },
        { sliderId: homeTop.id, version: 3 },
      ]),
    );
    const published = documents.get(sliderVersionKey({ sliderId: homeTop.id, version: 2 }))!
      .document as SliderDocument;
    const waitingDraft = documents.get(sliderVersionKey({ sliderId: homeTop.id, version: 3 }))!
      .document as SliderDocument;
    const headlines = (document: SliderDocument) => document.slides.map((slide) => slide.headline);
    expect(headlines(published).sort()).toEqual(
      ['Dates and sweets', 'Eid specials', 'Lamb for Eid', 'Old words', 'Paused lamb'].sort(),
    );
    expect(published.fallbackSlideId).toBe(
      published.slides.find((slide) => slide.headline === 'Eid specials')!.id,
    );
    expect(headlines(waitingDraft)).toEqual(
      expect.arrayContaining(['New words', 'Not yet approved']),
    );
    expect(headlines(waitingDraft)).not.toContain('Old words');
    const off = (await inUnit(() => sliders.slidesOff(market, [homeTop.id]))).get(homeTop.id)!;
    expect([...off]).toEqual([
      published.slides.find((slide) => slide.headline === 'Paused lamb')!.id,
    ]);
    expect(cartSlider.publishedVersion).toBe(2);

    // The home page: a published copy with Home top first and the banner off; the draft too.
    const page = await home();
    expect(topOf(page.published!.placements)).toEqual([
      { module: 'slider', enabled: true, config: { sliderId: homeTop.id } },
      { module: 'banner', enabled: false, config: { title: 'Eid specials' } },
    ]);
    expect(topOf(page.draft.placements)).toEqual([
      { module: 'slider', enabled: true, config: { sliderId: homeTop.id } },
      { module: 'banner', enabled: false, config: { title: 'Eid specials' } },
      { module: 'banner', enabled: true, config: { title: 'Free delivery' } },
    ]);
    expect(await inUnit(() => sliders.isPlaced(market, homeTop.id))).toBe(true);
    expect(recorded.filter((action) => action === 'storefront.slider.slides-moved')).toHaveLength(
      2,
    );

    // The old tables are as they were: a rollback to the previous release serves them unchanged.
    expect(await inUnit(() => slides.listSlides(market, 100))).toEqual(before);
    expect(before.map((slide) => slide.id)).toEqual(
      expect.arrayContaining([first, second, paused, waiting, edited, cart]),
    );

    // A second run, or another worker, finds the move done and writes nothing.
    clock.set(later(3));
    expect(value(await moveSlidesToSliders(deps, system))).toEqual({
      moved: false,
      sliders: 0,
      slides: 0,
      skipped: 0,
      home: 'none',
      notPlaced: null,
    });
    expect((await inUnit(() => sliders.list(market))).length).toBe(made.length);
    expect((await home()).published!.versionNo).toBe(page.published!.versionNo);
  });

  it('puts Home top back first when a home version from before the move is restored', async () => {
    const page = await home();
    const homeTop = (await inUnit(() => sliders.list(market))).find(
      (slider) => slider.name === 'Home top',
    )!;
    const old = page.versions.find((version) => version.versionNo === 1)!;
    clock.set(later(4));
    const restored = value<PageDetailView>(
      await restoreVersion(deps, admin, { page: 'home', versionId: old.id }),
    );
    expect(topOf(restored.draft.placements)).toEqual([
      { module: 'slider', enabled: true, config: { sliderId: homeTop.id } },
      { module: 'banner', enabled: false, config: { title: 'Eid specials' } },
    ]);
    // A version made after the move is restored as it is.
    const newer = page.versions.find((version) => version.versionNo === page.published!.versionNo)!;
    const again = value<PageDetailView>(
      await restoreVersion(deps, admin, { page: 'home', versionId: newer.id }),
    );
    expect(topOf(again.draft.placements)).toEqual(topOf(page.published!.placements));
  });
});
