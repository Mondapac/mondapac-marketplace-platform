import { parseId, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import {
  defaultConfig,
  NO_ITEMS,
  storedConfig,
  type ShowcaseConfig,
  type ShowcaseContent,
  type ShowcaseItems,
} from '../../domain/showcases';
import { EMPTY_SLIDER, SLIDER_LIMITS, type SliderDocument } from '../../domain/sliders';
import { MemoryMegaMenuSettingsStore } from '../mega-menu/memory-mega-menu-settings-store';
import { MemorySliderStore } from '../slider/memory-slider-store';
import type { BrandReferenceDependencies } from '../storefront-dependencies';
import { InMemoryShowcases } from '../testing/in-memory-showcases';
import {
  brandContentUses,
  BRAND_REFERENCE_EDITOR,
  moveBrandReferences,
} from './brand-references-flow';
import { MemoryBrandReferenceStore } from './memory-brand-reference-store';

// Brands upgrade PR 2.2: the sliders, showcases and brand page menus that name a merged brand
// follow it to the target and return on Undo, in any order of the events and more than once, and
// never touch what an admin changed since.

const T0 = Temporal.Instant.from('2026-12-24T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const [A, B, C, D] = [id<'Brand'>(0xa), id<'Brand'>(0xb), id<'Brand'>(0xc), id<'Brand'>(0xd)];
const EDITOR = id<'Account'>(0xed);
const SLIDER = id<'StorefrontSlider'>(0x51);
const SHOWCASE = id<'StorefrontShowcase'>(0x5c);
const LIVE = id<'StorefrontShowcaseVersion'>(0x101);
const DRAFT = id<'StorefrontShowcaseVersion'>(0x102);
const ONE = id(1);
const TWO = id(2);

const slide = (slideId: string, brand: string | null): SliderDocument['slides'][number] => ({
  id: slideId,
  style: 'beside',
  textSide: 'start',
  background: 'plain',
  picture: null,
  label: null,
  headline: 'Eid table',
  text: null,
  buttonLabel: null,
  target: brand === null ? null : { kind: 'brand', id: brand },
  when: { kind: 'always' },
  show: { device: 'all', categories: [], sellers: [] },
  sponsored: false,
});
const slider = (...slides: SliderDocument['slides'][number][]): SliderDocument => ({
  ...EMPTY_SLIDER,
  slides,
});

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('brand references in market %s (other market %s)', (code, otherCode) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(otherCode, 'default');
  const system = testCallContext(market, 'system', 'brand-references-0001');
  let sliders: MemorySliderStore;
  let showcases: InMemoryShowcases;
  let menus: MemoryMegaMenuSettingsStore;
  let store: MemoryBrandReferenceStore;
  let audits: AuditEntry[];
  let events: { type: string; aggregateId: string; aggregateVersion: number }[];
  let deps: BrandReferenceDependencies;
  let clock: FixedClock;

  beforeEach(() => {
    sliders = new MemorySliderStore();
    showcases = new InMemoryShowcases();
    menus = new MemoryMegaMenuSettingsStore();
    store = new MemoryBrandReferenceStore();
    audits = [];
    events = [];
    clock = new FixedClock(T0);
    let next = 0;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      audit: {
        record: (_c, entry) => {
          audits.push(entry);
          return Promise.resolve();
        },
      },
      clock,
      ids: { next: () => uuidV7(Date.now() + next++, new Uint8Array(10)) as never },
      outbox: {
        append: (_c, records) => {
          events.push(...(records as unknown as typeof events));
          return Promise.resolve();
        },
      },
      sliders,
      showcases,
      menuSettings: menus,
      brandReferences: store,
    };
  });

  /** One of catalog's events; `run` names the merge. */
  const tell = async (
    run: number,
    source: string,
    target: string,
    undone = false,
    context: CallContext = system,
  ) => {
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    const result = await moveBrandReferences(deps, context, {
      runId: id(0x9000 + run),
      sourceBrandId: source,
      targetBrandId: target,
      undone,
      // The time of the event: later runs are later, whatever order they are delivered in.
      at: T0.add({ minutes: run }),
    });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };

  // ---- sliders ----

  const saveSlider = async (kind: 'draft' | 'published', document: SliderDocument) => {
    const found = await sliders.find(market, SLIDER);
    const record = {
      version: (found?.version ?? 0) + 1,
      kind,
      document,
      restoredFrom: null,
      changedAt: T0,
      changedBy: EDITOR,
    };
    if (found === null) await sliders.create(market, { id: SLIDER, name: 'Home top' }, record);
    else await sliders.append(market, SLIDER, record);
  };
  const sliderNow = () => sliders.rows.get(SLIDER)!;
  const targetsOf = (document: SliderDocument | null | undefined) =>
    document?.slides.map((entry) =>
      entry.target !== null && 'id' in entry.target ? entry.target.id : null,
    );
  const publishedTargets = () => {
    const { slider: row, versions } = sliderNow();
    return targetsOf(versions.find((v) => v.version === row.publishedVersion)?.document);
  };
  const newestTargets = () => targetsOf(sliderNow().versions.at(-1)?.document);

  it('publishes a slider with the target and returns it on Undo', async () => {
    await saveSlider('draft', slider(slide(ONE, A), slide(TWO, D)));
    await saveSlider('published', {
      ...slider(slide(ONE, A), slide(TWO, D)),
      display: { ...EMPTY_SLIDER.display, seeAll: { kind: 'brand', id: A } },
    });

    expect(await tell(1, A, B)).toEqual({ sliders: 1, showcases: 0, menuPages: 0, skipped: 0 });
    expect(publishedTargets()).toEqual([B, D]);
    const now = sliderNow();
    expect(now.versions.at(-1)).toMatchObject({
      version: 3,
      kind: 'published',
      changedBy: BRAND_REFERENCE_EDITOR,
      document: { display: { seeAll: { kind: 'brand', id: B } } },
    });
    // The versions before are history: never rewritten.
    expect(targetsOf(now.versions[1]!.document)).toEqual([A, D]);
    expect(events).toMatchObject([
      { type: 'storefront.slider-texts-changed.v1', aggregateId: SLIDER, aggregateVersion: 3 },
    ]);
    expect(audits).toMatchObject([
      {
        action: 'storefront.brand-references.moved',
        targetId: id(0x9001),
        after: { cause: 'merged', sourceBrandId: A, targetBrandId: B, sliderCount: 1 },
      },
    ]);

    expect(await tell(1, A, B, true)).toMatchObject({ sliders: 1 });
    expect(publishedTargets()).toEqual([A, D]);
    expect(store.kept.get(`${code}|slider|${SLIDER}`)).toEqual([]);
    expect(audits.at(-1)).toMatchObject({ after: { cause: 'merge-undone' } });
  });

  it('keeps the draft newest, a draft, and still sent for approval', async () => {
    await saveSlider('draft', slider(slide(ONE, A)));
    await saveSlider('published', slider(slide(ONE, A)));
    await saveSlider('draft', slider(slide(ONE, D), slide(TWO, A)));
    await sliders.submit(market, SLIDER, 3, { at: T0, by: EDITOR });

    await tell(1, A, B);
    expect(publishedTargets()).toEqual([B]);
    expect(newestTargets()).toEqual([D, B]);
    expect(sliderNow().slider).toMatchObject({
      version: 5,
      publishedVersion: 4,
      submittedVersion: 5,
      submittedBy: EDITOR,
      submittedAt: T0,
    });
    expect(sliderNow().versions.at(-1)!.kind).toBe('draft');

    // The admin publishes that draft: slide one was theirs (D), slide two was moved.
    await saveSlider('published', slider(slide(ONE, D), slide(TWO, B)));
    await tell(1, A, B, true);
    expect(publishedTargets()).toEqual([D, A]);
  });

  it('leaves a brand an admin chose, even when it is the target', async () => {
    await saveSlider('draft', slider(slide(ONE, A)));
    await saveSlider('published', slider(slide(ONE, A)));
    // The draft already led to B by the admin's own choice.
    await saveSlider('draft', slider(slide(ONE, B)));
    await tell(1, A, B);
    await saveSlider('published', slider(slide(ONE, B)));
    await tell(1, A, B, true);
    expect(publishedTargets()).toEqual([B]);

    await tell(2, B, C);
    expect(publishedTargets()).toEqual([C]);
    await saveSlider('published', slider(slide(ONE, D)));
    await tell(2, B, C, true);
    expect(publishedTargets()).toEqual([D]);
  });

  it('skips a slider with no version left, and says so', async () => {
    await saveSlider('draft', slider(slide(ONE, A)));
    await sliders.append(market, SLIDER, {
      version: SLIDER_LIMITS.versions,
      kind: 'published',
      document: slider(slide(ONE, A)),
      restoredFrom: null,
      changedAt: T0,
      changedBy: EDITOR,
    });
    expect(await tell(1, A, B)).toEqual({ sliders: 0, showcases: 0, menuPages: 0, skipped: 1 });
    expect(publishedTargets()).toEqual([A]);
    expect(audits).toMatchObject([{ after: { skippedCount: 1 } }]);
  });

  // ---- the order of the events ----

  it.each([
    ['in order', ['m1', 'm2', 'u2', 'u1']],
    ['merges swapped', ['m2', 'm1', 'u2', 'u1']],
    ['Undos swapped', ['m1', 'm2', 'u1', 'u2']],
    ['an Undo before its merge', ['m1', 'u2', 'm2', 'u1']],
    ['every Undo first', ['u1', 'u2', 'm1', 'm2']],
    ['each event twice', ['m1', 'm1', 'm2', 'u2', 'm2', 'u2', 'u1', 'm1', 'u1']],
  ])('ends where it began after a chain and its Undo: %s', async (_name, order) => {
    await saveSlider('draft', slider(slide(ONE, A), slide(TWO, B)));
    await saveSlider('published', slider(slide(ONE, A), slide(TWO, B)));
    const chain = { 1: [A, B], 2: [B, C] } as const;
    for (const step of order) {
      const run = Number(step.slice(1)) as 1 | 2;
      await tell(run, ...chain[run], step.startsWith('u'));
    }
    expect(publishedTargets()).toEqual([A, B]);
  });

  it.each([
    [
      ['m1', 'm2'],
      [C, C],
    ],
    [
      ['m2', 'm1'],
      [C, C],
    ],
    // The first merge undone, then its target merged: A stands alone.
    [
      ['m1', 'u1', 'm2'],
      [A, C],
    ],
    [
      ['m1', 'm2', 'u1'],
      [A, C],
    ],
  ])('follows a chain: %j', async (order, expected) => {
    await saveSlider('draft', slider(slide(ONE, A), slide(TWO, B)));
    await saveSlider('published', slider(slide(ONE, A), slide(TWO, B)));
    for (const step of order) {
      const run = Number(step.slice(1));
      await tell(run, run === 1 ? A : B, run === 1 ? B : C, step.startsWith('u'));
    }
    expect(publishedTargets()).toEqual(expected);
  });

  it('settles a merge the other way round after an Undo, whichever comes first', async () => {
    await saveSlider('draft', slider(slide(ONE, A), slide(TWO, B)));
    await saveSlider('published', slider(slide(ONE, A), slide(TWO, B)));
    await tell(1, A, B);
    await tell(2, B, A);
    await tell(1, A, B, true);
    expect(publishedTargets()).toEqual([A, A]);
  });

  // ---- showcases ----

  const addShowcase = async (
    content: ShowcaseContent,
    live: [Partial<ShowcaseConfig>, Partial<ShowcaseItems>?] | null,
    draft: [Partial<ShowcaseConfig>, Partial<ShowcaseItems>?] | null = null,
  ) => {
    const base = {
      content,
      internalName: 'Brands',
      startsAt: null,
      endsAt: null,
      recurrence: null,
      stateCounter: 1,
      rowVersion: 1,
      createdAt: T0,
      updatedAt: T0,
    };
    await showcases.insertShowcase(market, {
      ...base,
      id: SHOWCASE,
      state: live === null ? 'draft' : 'paused',
      liveVersionId: live === null ? null : LIVE,
      draftVersionId: draft === null ? null : DRAFT,
      publishedAt: live === null ? null : T0,
    });
    for (const [version, versionId, body] of [
      [1, LIVE, live],
      [2, DRAFT, draft],
    ] as const) {
      if (body === null) continue;
      const config = { ...defaultConfig(content), ...body[0] };
      await showcases.insertVersion(
        market,
        {
          id: versionId,
          showcaseId: SHOWCASE,
          versionNo: version,
          content,
          layout: config.layout,
          sourceKind: config.source.kind,
          config: storedConfig(config),
          items: { ...NO_ITEMS, ...body[1] },
        },
        { at: T0, by: EDITOR },
      );
      if (versionId === LIVE) await showcases.markPublished(market, LIVE, { at: T0, by: EDITOR });
    }
  };
  const showcaseNow = () => showcases.showcases.get(SHOWCASE)!;
  const liveVersion = () => showcases.versionRows.get(showcaseNow().liveVersionId!)!;
  const draftVersion = () => showcases.versionRows.get(showcaseNow().draftVersionId!)!;

  it('publishes a showcase whose source, filter or fallback is the brand', async () => {
    const filters = { ...defaultConfig('product').filters!, brandId: A };
    await addShowcase('product', [
      {
        source: { kind: 'brand', brandId: A },
        filters,
        fallback: { source: { kind: 'brand', brandId: A }, title: null },
      },
    ]);
    expect(await tell(1, A, B)).toMatchObject({ showcases: 1 });
    expect(liveVersion()).toMatchObject({
      versionNo: 2,
      publishedBy: BRAND_REFERENCE_EDITOR,
      config: {
        source: { kind: 'brand', brandId: B },
        filters: { brandId: B },
        fallback: { source: { kind: 'brand', brandId: B } },
      },
    });
    // Paused stays paused; the buyers' cache key rises.
    expect(showcaseNow()).toMatchObject({ state: 'paused', stateCounter: 2, draftVersionId: null });
    expect(showcases.versionRows.get(LIVE)!.config).toMatchObject({ source: { brandId: A } });
    expect(events).toMatchObject([{ type: 'storefront.showcase-texts-changed.v1' }]);

    await tell(1, A, B, true);
    expect(liveVersion()).toMatchObject({
      versionNo: 3,
      config: { source: { brandId: A }, filters: { brandId: A } },
    });
  });

  it('changes a draft in place and keeps its last save, so a page schedule still publishes it', async () => {
    await addShowcase('product', null, [{ source: { kind: 'brand', brandId: A } }]);
    await tell(1, A, B);
    expect(draftVersion()).toMatchObject({
      id: DRAFT,
      config: { source: { brandId: B } },
      updatedAt: T0,
      updatedBy: EDITOR,
      publishedAt: null,
    });
    expect(events).toEqual([]);
    await tell(1, A, B, true);
    expect(draftVersion().config).toMatchObject({ source: { brandId: A } });
  });

  it('joins a hand-picked list that holds both brands, and gives the same list back', async () => {
    const picked = (...chosen: string[]): [Partial<ShowcaseConfig>, Partial<ShowcaseItems>] => [
      {},
      { chosen },
    ];
    await addShowcase('brand', picked(C, A, D, B), picked(A, D));
    await tell(1, A, B);
    expect(liveVersion().items.chosen).toEqual([C, B, D]);
    expect(draftVersion().items.chosen).toEqual([B, D]);
    await tell(1, A, B, true);
    expect(liveVersion().items.chosen).toEqual([C, A, D, B]);
    expect(draftVersion().items.chosen).toEqual([A, D]);
  });

  it('does not leave out the target where only the merged brand was left out', async () => {
    await addShowcase('brand', [
      { source: { kind: 'bestselling', window: '30d' } },
      { excluded: [A] },
    ]);
    expect(await tell(1, A, B)).toMatchObject({ showcases: 0 });
    expect(liveVersion()).toMatchObject({ id: LIVE, items: { excluded: [A] } });
  });

  // ---- the mega menu of a brand's page ----

  const MENU = id(0xe1);
  const give = (brand: string, menuId: string | null) =>
    menus.replaceAssignments(
      market,
      [],
      [
        {
          target: { kind: 'brand', key: brand },
          menuId,
          includeSubcategories: false,
          includeProducts: false,
        },
      ],
    );
  const menuOf = (brand: string) => menus.pages.get(code)?.get(`brand:${brand}`)?.menuId;

  it('gives the target page the menu, unless it has its own', async () => {
    await give(A, MENU);
    expect(await tell(1, A, B)).toMatchObject({ menuPages: 1 });
    expect([menuOf(A), menuOf(B)]).toEqual([undefined, MENU]);
    expect((await menus.find(market)).version).toBe(2);
    await tell(1, A, B, true);
    expect([menuOf(A), menuOf(B)]).toEqual([MENU, undefined]);

    await give(B, null);
    expect(await tell(2, A, B)).toMatchObject({ menuPages: 0 });
    expect([menuOf(A), menuOf(B)]).toEqual([MENU, null]);
    await tell(2, A, B, true);
    expect([menuOf(A), menuOf(B)]).toEqual([MENU, null]);
  });

  it('leaves the page alone when an admin took the menu off since', async () => {
    await give(A, MENU);
    await tell(1, A, B);
    await menus.replaceAssignments(market, [{ kind: 'brand', key: B }], []);
    expect(await tell(1, A, B, true)).toMatchObject({ menuPages: 0 });
    expect([menuOf(A), menuOf(B)]).toEqual([undefined, undefined]);
  });

  // ---- the rest ----

  it('touches nothing of another Market, and only the system may run it', async () => {
    await saveSlider('draft', slider(slide(ONE, A)));
    await saveSlider('published', slider(slide(ONE, A)));
    await tell(1, A, B, false, testCallContext(other, 'system', 'brand-references-0002'));
    expect(publishedTargets()).toEqual([A]);
    expect(audits).toEqual([]);

    const admin = adminOf('admin');
    const news = {
      runId: id(1),
      sourceBrandId: A,
      targetBrandId: B,
      undone: false,
      at: T0,
    };
    expect(await moveBrandReferences(deps, admin, news)).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
  });

  const adminOf = (population: 'admin' | 'seller') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: EDITOR,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? id<'Seller'>(0x5e) : null,
      }),
      'brand-references-0003',
    );

  it('names what a merge would move, in what buyers see or in a draft', async () => {
    await saveSlider('draft', slider(slide(ONE, A)));
    await addShowcase('brand', [{}, { chosen: [D] }], [{}, { chosen: [A, D] }]);
    await give(A, MENU);
    await give(D, MENU);
    const all = { sliders: true, showcases: true };
    const uses = await brandContentUses(deps, adminOf('admin'), B, [A, C, D], all);
    if (!uses.ok) throw new Error(uses.error.code);
    expect(Object.fromEntries(uses.value)).toEqual({
      [A]: {
        sliders: [{ id: SLIDER, name: 'Home top' }],
        showcases: [{ id: SHOWCASE, name: 'Brands' }],
        menuPage: true,
      },
      [C]: { sliders: [], showcases: [], menuPage: false },
      [D]: { sliders: [], showcases: [{ id: SHOWCASE, name: 'Brands' }], menuPage: true },
    });
    // A kind the caller may not see keeps its items, without their names.
    for (const kind of ['sliders', 'showcases'] as const) {
      const partly = await brandContentUses(deps, adminOf('admin'), B, [A], {
        ...all,
        [kind]: false,
      });
      const use = partly.ok ? partly.value.get(A)! : null;
      expect({
        sliders: use?.sliders.map((item) => item.name),
        showcases: use?.showcases.map((item) => item.name),
      }).toEqual({ sliders: ['Home top'], showcases: ['Brands'], [kind]: [null] });
    }
    // The target's page has a menu of its own: none would move there.
    const toD = await brandContentUses(deps, adminOf('admin'), D, [A], all);
    expect(toD.ok && toD.value.get(A)?.menuPage).toBe(false);
    expect(await brandContentUses(deps, adminOf('seller'), B, [A], all)).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
  });
});
