import { ok as okResult, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import {
  addModule,
  createPage,
  viewPage,
  type PageDetailView,
} from '../../src/modules/storefront/application/page-flow';
import { publishPageWithShowcases } from '../../src/modules/storefront/application/publish-page-with-showcases-flow';
import {
  createShowcase,
  updateShowcaseDraft,
  type ShowcaseDetailView,
} from '../../src/modules/storefront/application/showcase-flow';
import type { StorefrontDependencies } from '../../src/modules/storefront/application/storefront-dependencies';
import { defaultConfig, storedConfig } from '../../src/modules/storefront/domain/showcases';
import { PrismaPageRepository } from '../../src/modules/storefront/infrastructure/prisma-page.repository';
import { PrismaSliderStore } from '../../src/modules/storefront/infrastructure/prisma-slider.store';
import { PrismaShowcaseRepository } from '../../src/modules/storefront/infrastructure/prisma-showcase.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { RecordingOutbox } from '../support/catalog-tag-fakes';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';

// A page published with its ticked draft showcases through the real unit of work, in both Market
// fixtures (page editor 1.2; john's Q2): everything goes live together, and one showcase refused
// rolls back the page and the showcases already published in the same unit, so buyers never see a
// half-published page. The claim terms are a fake (certification's matcher has its own specs).

const T0 = Temporal.Instant.from('2026-12-22T22:00:00Z');

describe.each(TEST_MARKETS)('page published with its showcases in market %s (database)', (code) => {
  const market: MarketContext = marketOf(code);
  const clock = new FixedClock(T0.add({ hours: TEST_MARKETS.indexOf(code) * 24 }));
  const ids = new UuidV7IdGenerator(clock);
  let db: Persistence;
  let deps: StorefrontDependencies;
  let audited: string[];

  const context: CallContext = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    `pub-sc-${code.toLowerCase()}-0001`,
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
      outbox: new RecordingOutbox(),
      pageTranslations: undefined as never,
      audit: {
        record: (_c, entry) => {
          audited.push(entry.action);
          return Promise.resolve();
        },
      },
      ids,
      siteOffers: { describeMany: () => Promise.resolve(new Map()) },
      clock,
    };
  });
  beforeEach(() => {
    audited = [];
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
  const showcaseRow = (id: string) =>
    db.unitOfWork
      .run(market, async () =>
        okResult(await deps.showcases.findShowcase(market, id as Id<'StorefrontShowcase'>)),
      )
      .then((result) => (result.ok ? result.value : null));
  const pageNow = async (page: PageDetailView) =>
    value<PageDetailView>(await viewPage(deps, context, { page: page.id! }));

  it('publishes the page and its ticked showcases in one unit', async () => {
    const page = await landingPage();
    const first = await draftShowcase('Iftar favourites');
    const second = await draftShowcase('Eid gifts');
    await onPage(page, first);
    const ready = await onPage(page, second);
    audited = [];
    const published = value<PageDetailView>(await publishWith(ready, [tick(first), tick(second)]));
    expect(published.publishedVersionNo).toBe(ready.draft.versionNo);
    expect(await showcaseRow(first.id)).toMatchObject({ state: 'live', draftVersionId: null });
    expect(await showcaseRow(second.id)).toMatchObject({ state: 'live', draftVersionId: null });
    expect(audited).toEqual([
      'storefront.page.publish',
      'storefront.showcase.publish',
      'storefront.showcase.publish',
    ]);
  });

  it('rolls back the page and the showcases before it when one showcase is refused', async () => {
    const page = await landingPage();
    const first = await draftShowcase('Iftar favourites');
    const claimed = await draftShowcase('Qorvane picks');
    const titled = value<ShowcaseDetailView>(
      await updateShowcaseDraft(deps, context, {
        showcase: claimed.id,
        body: { config: { ...storedConfig(defaultConfig('product')), title: 'Qorvane certified' } },
      }),
    );
    await onPage(page, first);
    const ready = await onPage(page, claimed);
    const refused = await publishWith(ready, [tick(first), tick(titled)]);
    expect(refused.ok).toBe(false);
    expect(refused.ok ? null : refused.error).toMatchObject({
      code: 'storefront.page-showcase-refused',
      showcase: {
        id: claimed.id,
        name: 'Qorvane picks',
        code: 'storefront.showcase-checks-failed',
      },
    });
    // Nothing went live: the page has no published version and the first showcase is a draft.
    const after = await pageNow(ready);
    expect(after.publishedVersionNo).toBeNull();
    expect(after.draft.versionNo).toBe(ready.draft.versionNo);
    expect(await showcaseRow(first.id)).toMatchObject({
      state: 'draft',
      liveVersionId: null,
      draftVersionId: first.draft!.id,
    });
    // Ticked alone, the first one goes with the page.
    value(await publishWith(after, [tick(first)]));
    expect(await showcaseRow(first.id)).toMatchObject({ state: 'live' });
    expect(await showcaseRow(claimed.id)).toMatchObject({ state: 'draft' });
  });
});
