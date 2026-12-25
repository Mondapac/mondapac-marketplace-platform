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
  type PageDetailView,
} from '../../src/modules/storefront/application/page-flow';
import { publishPageWithShowcases } from '../../src/modules/storefront/application/publish-page-with-showcases-flow';
import {
  createShowcase,
  type ShowcaseDetailView,
} from '../../src/modules/storefront/application/showcase-flow';
import type { StorefrontDependencies } from '../../src/modules/storefront/application/storefront-dependencies';
import {
  campaignPages,
  campaignPopups,
  campaignShowcases,
  campaignSlides,
  slideChoices,
} from '../../src/modules/storefront/application/campaign-content-flow';
import { EMPTY_SLIDER, type SliderSlide } from '../../src/modules/storefront/domain/sliders';
import { PrismaPageRepository } from '../../src/modules/storefront/infrastructure/prisma-page.repository';
import { PrismaPopupRepository } from '../../src/modules/storefront/infrastructure/prisma-popup.repository';
import { PrismaSliderStore } from '../../src/modules/storefront/infrastructure/prisma-slider.store';
import { PrismaShowcaseRepository } from '../../src/modules/storefront/infrastructure/prisma-showcase.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { RecordingOutbox } from '../support/catalog-tag-fakes';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// What a marketing campaign reads of the site content linked to it (marketing plan PR 4.2), on the
// real tables in both Market fixtures: the state of a page, popup, showcase and slide by its own
// rules, and never one of another Market.

const T0 = Temporal.Instant.from('2026-12-22T22:00:00Z');

describe.each(TEST_MARKETS)('site content of a campaign in market %s (database)', (code) => {
  const market: MarketContext = marketOf(code);
  const clock = new FixedClock(T0.add({ hours: TEST_MARKETS.indexOf(code) * 24 }));
  const now = clock.now();
  const ids = new UuidV7IdGenerator({ now: () => Temporal.Now.instant() });
  let db: Persistence;
  let deps: StorefrontDependencies;

  const context: CallContext = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    `cc-db-${code.toLowerCase()}-0001`,
  );

  beforeAll(() => {
    db = createPersistence();
    deps = {
      unitOfWork: db.unitOfWork,
      pages: new PrismaPageRepository(db.service),
      showcases: new PrismaShowcaseRepository(db.service),
      sliders: new PrismaSliderStore(db.service),
      siteTargets: undefined as never,
      brands: undefined as never,
      claimTerms: {
        find: (_c, texts) => Promise.resolve(okResult(texts.map((text) => /qorvane/iu.test(text)))),
      },
      slides: undefined as never,
      popups: new PrismaPopupRepository(db.service),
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
      outbox: new RecordingOutbox(),
      pageTranslations: undefined as never,
      audit: {
        record: () => Promise.resolve(),
      },
      ids,
      siteOffers: { describeMany: () => Promise.resolve(new Map()) },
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
  let n = 0;
  const landingPage = async () =>
    value<PageDetailView>(
      await createPage(deps, context, {
        templateKey: 'campaign-landing',
        title: 'Ramadan specials',
        slug: `ramadan-${code.toLowerCase()}-${(n += 1)}-${Date.now().toString(36)}`,
      }),
    );
  const draftShowcase = async (name: string) =>
    value<ShowcaseDetailView>(
      await createShowcase(deps, context, { internalName: name, content: 'product' }),
    );
  const onPage = async (page: PageDetailView, showcase: ShowcaseDetailView) =>
    value<PageDetailView>(
      await addModule(deps, context, {
        page: page.id!,
        slot: 'main',
        body: { module: 'showcase', config: { showcaseId: showcase.id } },
      }),
    );
  const tick = (showcase: ShowcaseDetailView) => ({
    id: showcase.id,
    versionId: showcase.draft!.id,
    updatedAt: showcase.draft!.updatedAt.toString(),
  });
  const publishWith = (page: PageDetailView, ticked: readonly Record<string, unknown>[]) =>
    publishPageWithShowcases(deps, context, {
      page: page.id!,
      body: {
        versionNo: page.draft.versionNo,
        updatedAt: page.draft.updatedAt!.toString(),
        showcases: ticked,
      },
    });
  const inUnit = async <T>(work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run<T, never>(market, async () => okResult(await work()));
    if (!result.ok) throw new Error('refused');
    return result.value;
  };
  const abroad = (): CallContext => {
    const other = marketOf(otherMarketOf(code));
    const actor = testAuthenticatedActor(other, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    });
    return testCallContext(other, actor, `cc-db-${code.toLowerCase()}-0002`);
  };
  const by = ids.next<'Account'>();

  it('tells a draft page and showcase from published ones, and where buyers find the page', async () => {
    const page = await landingPage();
    const placed = await draftShowcase('Iftar favourites');
    const alone = await draftShowcase('Eid gifts');
    const ready = await onPage(page, placed);
    const pageRef = { kind: 'PAGE', id: page.id!, slideId: null } as const;
    const refs = [placed, alone].map(
      ({ id }) => ({ kind: 'SHOWCASE', id, slideId: null }) as const,
    );
    const pageFacts = async () => value(await campaignPages(deps, context, [pageRef]));
    const showcaseFacts = async () =>
      value(await campaignShowcases(deps, context, refs))
        .map((one) => [one.name, one.status, one.placed])
        .sort();
    expect(await pageFacts()).toEqual([
      {
        ...pageRef,
        name: 'Ramadan specials',
        detail: expect.stringMatching(/^\/l\/ramadan-/) as string,
        status: 'draft',
        startsAt: null,
        endsAt: null,
        placed: true,
        areas: null,
      },
    ]);
    expect(await showcaseFacts()).toEqual([
      ['Eid gifts', 'draft', false],
      ['Iftar favourites', 'draft', false],
    ]);
    value(await publishWith(ready, [tick(placed)]));
    expect(await pageFacts()).toMatchObject([{ status: 'live' }]);
    expect(await showcaseFacts()).toEqual([
      ['Eid gifts', 'draft', false],
      ['Iftar favourites', 'live', true],
    ]);
    expect(value(await campaignPages(deps, abroad(), [pageRef]))).toEqual([]);
    expect(value(await campaignShowcases(deps, abroad(), refs))).toEqual([]);
  });

  it('answers the areas and dates of a popup, from the approved version once there is one', async () => {
    const id = ids.next<'StorefrontPopup'>();
    const stamp = { at: now, by };
    const window = { startsAt: now, endsAt: now.add({ hours: 48 }) };
    const common = { format: 'modal' as const, internalName: 'Eid delivery', priority: 50 };
    const popup = {
      ...common,
      ...window,
      id,
      state: 'draft' as const,
      liveVersionId: null,
      draftVersionId: null,
      submittedVersionId: null,
      submittedBy: null,
      createdAt: now,
      updatedAt: now,
    };
    const version = (versionNo: number, areas: readonly string[]) => ({
      ...common,
      ...window,
      id: ids.next<'StorefrontPopupVersion'>(),
      popupId: id,
      versionNo,
      content: { headline: 'Eid delivery', ctaLabel: 'See', ctaPath: '/offers' },
      targeting: {
        audience: 'everyone',
        devices: 'all',
        areas: [...areas],
        pages: [{ scope: 'home', includeSubcategories: false }],
      },
      timing: { trigger: 'delay', delaySeconds: 8, restDays: 7, maxViews: 3 },
      endsWithOffer: false,
      createdAt: now,
      createdBy: by,
    });
    const [approved, newer] = [version(1, ['north']), version(2, [])];
    await inUnit(async () => {
      await deps.popups.insertPopup(market, popup, by);
      await deps.popups.insertVersion(market, approved);
      await deps.popups.insertVersion(market, newer);
      await deps.popups.updatePopup(market, id, { draftVersionId: newer.id }, stamp);
    });
    const ref = { kind: 'POPUP', id, slideId: null } as const;
    const facts = async (of = context) => value(await campaignPopups(deps, of, [ref]));
    expect(await facts()).toEqual([
      {
        ...ref,
        name: 'Eid delivery',
        detail: null,
        status: 'draft',
        ...window,
        placed: true,
        areas: [],
      },
    ]);
    const live = { state: 'approved' as const, liveVersionId: approved.id };
    await inUnit(async () => {
      await deps.popups.markApproved(market, approved.id, stamp);
      await deps.popups.updatePopup(market, id, live, stamp);
    });
    expect(await facts()).toMatchObject([{ status: 'live', areas: ['north'] }]);
    expect(await facts(abroad())).toEqual([]);
  });

  it('names a slide by its slider and words, and says whether buyers get it', async () => {
    const slide = (headline: string, over: Partial<SliderSlide> = {}): SliderSlide => ({
      id: ids.next(),
      style: 'beside',
      textSide: 'start',
      background: 'plain',
      picture: null,
      label: null,
      headline,
      text: null,
      buttonLabel: null,
      target: null,
      when: { kind: 'always' },
      show: { device: 'all', categories: [], sellers: [] },
      sponsored: false,
      ...over,
    });
    const [shown, off, added] = [slide('Eid table'), slide('Dates'), slide('Not yet')];
    const id = ids.next<'StorefrontSlider'>();
    const stamp = { at: now, by };
    const version = (n: number, kind: 'draft' | 'published', slides: SliderSlide[]) => ({
      version: n,
      kind,
      document: { ...EMPTY_SLIDER, slides },
      restoredFrom: null,
      changedAt: now,
      changedBy: by,
    });
    await inUnit(async () => {
      await deps.sliders.create(market, { id, name: 'Home hero' }, version(1, 'draft', []));
      await deps.sliders.lock(market, id);
      await deps.sliders.append(market, id, version(2, 'published', [shown, off]));
      await deps.sliders.append(market, id, version(3, 'draft', [shown, off, added]));
      await deps.sliders.switchSlide(market, id, off.id, false, stamp);
    });
    const refs = [shown, off, added, slide('Gone')].map(
      (one) => ({ kind: 'SLIDE', id, slideId: one.id }) as const,
    );
    const facts = async (of = context) => value(await campaignSlides(deps, of, refs));
    expect((await facts()).map((one) => [one.name, one.detail, one.status, one.placed])).toEqual([
      ['Home hero', 'Eid table', 'live', false],
      ['Home hero', 'Dates', 'paused', false],
      ['Home hero', 'Not yet', 'draft', false],
    ]);
    const choices = value(await slideChoices(deps, context)).filter((one) => one.sliderId === id);
    expect(choices).toEqual(
      [shown, off, added].map((one, index) => ({
        sliderId: id,
        sliderName: 'Home hero',
        slideId: one.id,
        position: index + 1,
        words: one.headline,
      })),
    );
    await inUnit(async () => {
      await deps.sliders.lock(market, id);
      await deps.sliders.submit(market, id, 3, stamp);
      await deps.sliders.setPaused(market, id, true, stamp);
    });
    expect((await facts()).map((one) => one.status)).toEqual(['paused', 'paused', 'pending']);
    expect(await facts(abroad())).toEqual([]);
    expect(value(await slideChoices(deps, abroad())).map((one) => one.sliderId)).not.toContain(id);
  });
});
