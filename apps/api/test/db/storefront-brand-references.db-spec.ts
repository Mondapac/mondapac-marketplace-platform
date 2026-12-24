import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { moveBrandReferences } from '../../src/modules/storefront/application/brand-references/brand-references-flow';
import { sliderVersionKey } from '../../src/modules/storefront/application/ports/slider.store';
import type { BrandReferenceDependencies } from '../../src/modules/storefront/application/storefront-dependencies';
import {
  defaultConfig,
  NO_ITEMS,
  storedConfig,
} from '../../src/modules/storefront/domain/showcases';
import { EMPTY_SLIDER, type SliderDocument } from '../../src/modules/storefront/domain/sliders';
import { PrismaBrandReferenceStore } from '../../src/modules/storefront/infrastructure/prisma-brand-reference.store';
import { PrismaMegaMenuSettingsStore } from '../../src/modules/storefront/infrastructure/prisma-mega-menu-settings.store';
import { PrismaShowcaseRepository } from '../../src/modules/storefront/infrastructure/prisma-showcase.repository';
import { PrismaSliderStore } from '../../src/modules/storefront/infrastructure/prisma-slider.store';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { RecordingOutbox } from '../support/catalog-tag-fakes';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';

// Brands upgrade PR 2.2 on PostgreSQL, as the application's own role: a merge and its Undo move the
// brand of a slider, a showcase (its published version stays as it was: a new one is published) and
// a brand page's mega menu, and put it back; two events at once are worked one after the other; the
// same event again writes nothing. Each fixture has a Market of its own: the settings row of the
// mega menus is one per Market and other spec files count it.

const T0 = Temporal.Instant.from('2026-12-24T00:00:00Z');
const OWN_MARKET: Readonly<Record<string, string>> = { AU: 'YQ', ZZ: 'YR' };

describe.each(TEST_MARKETS)('brand references in market %s (database integration)', (code) => {
  const market: MarketContext = marketOf(OWN_MARKET[code]!);
  const clock = new FixedClock(T0.add({ hours: TEST_MARKETS.indexOf(code) }));
  const ids = new UuidV7IdGenerator(clock);
  const system = testCallContext(market, 'system', `brand-refs-${code.toLowerCase()}-0001`);
  const editor = ids.next<'Account'>();
  const stamp = { at: T0, by: editor };
  let db: Persistence;
  let sliders: PrismaSliderStore;
  let showcases: PrismaShowcaseRepository;
  let menus: PrismaMegaMenuSettingsStore;
  let store: PrismaBrandReferenceStore;
  let deps: BrandReferenceDependencies;

  beforeAll(() => {
    db = createPersistence();
    sliders = new PrismaSliderStore(db.service);
    showcases = new PrismaShowcaseRepository(db.service);
    menus = new PrismaMegaMenuSettingsStore(db.service);
    store = new PrismaBrandReferenceStore(db.service);
    deps = {
      unitOfWork: db.unitOfWork,
      audit: { record: () => Promise.resolve() },
      clock,
      ids,
      outbox: new RecordingOutbox(),
      sliders,
      showcases,
      menuSettings: menus,
      brandReferences: store,
    };
  });
  afterAll(() => db.close());

  const inUnit = async <T>(work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run<T, never>(market, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const tell = async (runId: string, source: string, target: string, undone = false) => {
    const at = clock.now();
    const result = await moveBrandReferences(deps, system, {
      runId,
      sourceBrandId: source,
      targetBrandId: target,
      undone,
      at,
    });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };

  const document = (brandId: string): SliderDocument => ({
    ...EMPTY_SLIDER,
    slides: [
      {
        id: ids.next(),
        style: 'beside',
        textSide: 'start',
        background: 'plain',
        picture: null,
        label: null,
        headline: 'Eid table',
        text: null,
        buttonLabel: null,
        target: { kind: 'brand', id: brandId },
        when: { kind: 'always' },
        show: { device: 'all', categories: [], sellers: [] },
        sponsored: false,
      },
    ],
  });

  /** A published slider with a later draft, a published hand-picked showcase with a draft, a page menu. */
  async function content(a: string, b: string) {
    const sliderId = ids.next<'StorefrontSlider'>();
    const showcaseId = ids.next<'StorefrontShowcase'>();
    const live = ids.next<'StorefrontShowcaseVersion'>();
    const draft = ids.next<'StorefrontShowcaseVersion'>();
    await inUnit(async () => {
      const record = { restoredFrom: null, changedAt: T0, changedBy: editor };
      const doc = document(a);
      expect(
        await sliders.create(
          market,
          { id: sliderId, name: `Home ${sliderId.slice(-6)}` },
          { ...record, version: 1, kind: 'draft', document: doc },
        ),
      ).toBe('created');
      await sliders.append(market, sliderId, {
        ...record,
        version: 2,
        kind: 'published',
        document: doc,
      });
      await sliders.append(market, sliderId, {
        ...record,
        version: 3,
        kind: 'draft',
        document: doc,
      });
      await showcases.insertShowcase(
        market,
        {
          id: showcaseId,
          content: 'brand',
          internalName: 'Brands',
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
        },
        editor,
      );
      const config = defaultConfig('brand');
      for (const [id, versionNo] of [
        [live, 1],
        [draft, 2],
      ] as const) {
        await showcases.insertVersion(
          market,
          {
            id,
            showcaseId,
            versionNo,
            content: 'brand',
            layout: config.layout,
            sourceKind: config.source.kind,
            config: storedConfig(config),
            items: { ...NO_ITEMS, chosen: [a, b] },
          },
          stamp,
        );
      }
      await showcases.markPublished(market, live, stamp);
      await showcases.updateShowcase(
        market,
        showcaseId,
        { state: 'live', liveVersionId: live, draftVersionId: draft, publishedAt: T0 },
        stamp,
      );
      await menus.lock(market);
      await menus.replaceAssignments(
        market,
        [],
        [
          {
            target: { kind: 'brand', key: a },
            menuId: null,
            includeSubcategories: false,
            includeProducts: false,
          },
        ],
        stamp,
      );
    });
    const read = () =>
      inUnit(async () => {
        const slider = (await sliders.find(market, sliderId))!;
        const versions = await sliders.versions(market, [
          { sliderId, version: slider.publishedVersion! },
          { sliderId, version: slider.version },
        ]);
        const brandOf = (version: number) => {
          const target = versions.get(sliderVersionKey({ sliderId, version }))!.document!.slides[0]!
            .target;
          return target?.kind === 'brand' ? target.id : null;
        };
        const showcase = (await showcases.findShowcase(market, showcaseId))!;
        const chosen = async (id: Id<'StorefrontShowcaseVersion'>) =>
          (await showcases.findVersion(market, showcaseId, id))!.items.chosen;
        const rows = await menus.assignments(market, {
          targets: [a, b].map((key) => ({ kind: 'brand' as const, key })),
        });
        return {
          slider: [slider.version, brandOf(slider.publishedVersion!), brandOf(slider.version)],
          live: await chosen(showcase.liveVersionId!),
          draft: await chosen(showcase.draftVersionId!),
          first: await chosen(live),
          menu: rows.map((row) => row.target.key),
        };
      });
    return read;
  }

  it('moves every reference on a merge and returns it on Undo', async () => {
    const [a, b, run] = [ids.next(), ids.next(), ids.next()];
    const read = await content(a, b);
    expect(await tell(run, a, b)).toEqual({ sliders: 1, showcases: 1, menuPages: 1, skipped: 0 });
    const merged = { slider: [5, b, b], live: [b], draft: [b], first: [a, b], menu: [b] };
    expect(await read()).toEqual(merged);

    // Delivered again: nothing is written.
    expect(await tell(run, a, b)).toEqual({ sliders: 0, showcases: 0, menuPages: 0, skipped: 0 });
    expect(await read()).toEqual(merged);

    expect(await tell(run, a, b, true)).toMatchObject({ sliders: 1, showcases: 1, menuPages: 1 });
    expect(await read()).toEqual({
      slider: [7, a, a],
      live: [a, b],
      draft: [a, b],
      first: [a, b],
      menu: [a],
    });
    const kept = await inUnit(() => store.places(market));
    expect(kept).toEqual([]);
  });

  it('works a chain delivered at once one event after the other', async () => {
    const [a, b, c] = [ids.next(), ids.next(), ids.next()];
    const [first, second] = [ids.next(), ids.next()];
    const read = await content(a, b);
    await Promise.all([tell(second, b, c), tell(first, a, b)]);
    expect(await read()).toMatchObject({ live: [c], draft: [c], menu: [] });
    expect((await read()).slider.slice(1)).toEqual([c, c]);

    await Promise.all([tell(first, a, b, true), tell(second, b, c, true)]);
    expect(await read()).toMatchObject({ live: [a, b], draft: [a, b], menu: [a] });
    expect((await read()).slider.slice(1)).toEqual([a, a]);
  });

  it('keeps an Undo that arrives before its merge', async () => {
    const [a, b, run] = [ids.next(), ids.next(), ids.next()];
    const read = await content(a, b);
    await tell(run, a, b, true);
    await tell(run, a, b);
    expect(await read()).toMatchObject({ slider: [3, a, a], live: [a, b], menu: [a] });
    expect(await inUnit(() => store.findMerge(market, run))).toMatchObject({ undone: true });
  });
});
