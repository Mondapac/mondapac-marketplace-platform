import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { ServedSlot } from '../../domain/placements';
import { EMPTY_SLIDER, type SliderSlide } from '../../domain/sliders';
import type { PageRepository } from '../ports/page.repository';
import type { SlideImageStore } from '../ports/slide-image.store';
import { MemorySliderStore } from './memory-slider-store';
import {
  drawPageSliders,
  PageSliderMemory,
  readPageSliders,
  SLIDER_FACTS_MS,
} from './page-sliders';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { fakePlanPages } from '../fake-plan-pages';

// The sliders inside a page's answer, in both Market fixtures: which slides leave the server, their
// final addresses at every category level, the picture for the buyer's language, and what a silent
// owner, a dead link, a date and the short memory do to them.

const T0 = Temporal.Instant.from('2026-12-23T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const ADMIN = id<'Account'>(0xad);
const SLIDER = id<'StorefrontSlider'>(0x51);
const PRODUCT = id<'Product'>(0xb1);
const SELLER = id<'Seller'>(0x5e);
const BRAND = id<'Brand'>(0xb7);
const IMAGE = id<'SlideImage'>(0x61);
const IMAGE_FA = id<'SlideImage'>(0x62);
const IMAGE_PHONE = id<'SlideImage'>(0x63);
const CATEGORIES = [1, 2, 3, 4].map((level) => ({
  id: id<'Category'>(0xc0 + level),
  parentId: level === 1 ? null : (id<'Category'>(0xc0 + level - 1) as string),
  slug: `level-${level}`,
  name: `Level ${level}`,
  inMenu: true,
  imageUrl: null,
}));

let n = 0;
const slide = (over: Partial<SliderSlide> = {}): SliderSlide => ({
  id: id((n += 1)),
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

describe.each(['AU', 'ZZ'] as const)('the sliders of a page in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const buyer = testCallContext(market, 'anonymous');
  let store: MemorySliderStore;
  let clock: FixedClock;
  let products: Map<string, { name: string; categoryId: null; imageId: null }> | null;
  let asked: number;
  /** Reviewed translations by key; null: the languages module does not answer. */
  let translated: Record<string, string> | null;
  let deps: Parameters<typeof readPageSliders>[0];

  beforeEach(() => {
    store = new MemorySliderStore();
    clock = new FixedClock(T0);
    products = new Map([[PRODUCT, { name: 'Lamb Shoulder', categoryId: null, imageId: null }]]);
    asked = 0;
    translated = {};
    const answer = <T>(value: T) => {
      asked += 1;
      return Promise.resolve(value);
    };
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      sliders: store,
      siteOffers: { describeMany: () => Promise.resolve(new Map()) },
      clock,
      pages: {
        publishedSystemKeys: () => Promise.resolve([]),
      } as unknown as PageRepository,
      slideImages: {
        existing: (_market: MarketContext, ids: readonly string[]) =>
          Promise.resolve(
            new Map(
              ids.map((entry) => [entry, { hasMobile: entry === IMAGE || entry === IMAGE_PHONE }]),
            ),
          ),
      } as unknown as SlideImageStore,
      siteTargets: {
        languages: () => answer(null),
        categories: () => answer(CATEGORIES),
        products: () => answer(products),
        sellerOfSlug: () => answer(null),
        brandOfSlug: () => answer(null),
      },
      links: {
        categories: () => answer(null),
        sellerSlugs: () => answer(new Map([[SELLER, 'halal-hub']])),
      },
      brands: { liveBrands: () => answer(new Map([[BRAND, 'al-noor']])) },
      pageTranslations: {
        reviewedKeys: () => Promise.resolve(null),
        sync: () => Promise.resolve({ ok: true }),
        texts: () => Promise.resolve(null),
        textsOf: (_context, _language, prefixes) => {
          expect(prefixes).toEqual([`page.s-${SLIDER}.`]);
          return translated === null
            ? Promise.reject(new Error('down'))
            : Promise.resolve(translated);
        },
      },
    };
  });

  const slotsOf = (...ids: string[]) =>
    [
      {
        key: 'top',
        kind: 'modules',
        width: 'full',
        modules: ids.map((sliderId, index) => ({
          id: `pl-${index}`,
          module: 'slider',
          config: { sliderId },
        })),
      },
    ] as readonly ServedSlot[];
  const publish = async (slides: SliderSlide[], fallbackSlideId: string | null = null) => {
    const record = {
      document: { ...EMPTY_SLIDER, slides, fallbackSlideId },
      restoredFrom: null,
      changedAt: T0,
      changedBy: ADMIN,
    };
    await store.create(
      market,
      { id: SLIDER, name: 'Home top' },
      { ...record, version: 1, kind: 'draft' },
    );
    await store.append(market, SLIDER, { ...record, version: 2, kind: 'published' });
  };
  const draw = async (language: string | null = null, memory?: PageSliderMemory) =>
    drawPageSliders(
      deps,
      buyer,
      await readPageSliders(deps, buyer, slotsOf(SLIDER, SLIDER)),
      language,
      memory,
    );
  const hrefs = async (memory?: PageSliderMemory) =>
    (await draw(null, memory)).flatMap((slider) => slider.slides.map((entry) => entry.href));

  it('links every kind of target to its page, a category at every level', async () => {
    await publish([
      ...CATEGORIES.map((row) => slide({ target: { kind: 'category', id: row.id } as never })),
      slide({ target: { kind: 'product', id: PRODUCT } }),
      slide({ target: { kind: 'seller', id: SELLER } }),
      slide({ target: { kind: 'brand', id: BRAND } }),
    ]);
    expect(await hrefs()).toEqual([
      '/c/level-1',
      '/c/level-2',
      '/c/level-3',
      '/c/level-4',
      `/p/lamb-shoulder-${PRODUCT}`,
      '/s/halal-hub',
      '/brands/al-noor',
    ]);
  });

  it('hides a slide whose target is gone or whose owner is silent, and shows the fallback', async () => {
    const fallback = slide({ headline: 'Always here' });
    await publish([slide({ target: { kind: 'product', id: PRODUCT } }), fallback], fallback.id);
    expect(await hrefs()).toEqual([`/p/lamb-shoulder-${PRODUCT}`]);
    products = new Map();
    expect((await draw())[0]!.slides.map((entry) => entry.headline)).toEqual(['Always here']);
    products = null;
    expect((await draw())[0]!.slides.map((entry) => entry.headline)).toEqual(['Always here']);
  });

  it('links to a plan page only while a program on it is live', async () => {
    const plan = fakePlanPages();
    deps = plan.into(deps);
    await publish([slide({ target: { kind: 'info-page', key: 'club' } }), slide()]);
    expect(await hrefs()).toEqual([null]);
    plan.state.live = true;
    expect(await hrefs()).toEqual(['/club', null]);
  });

  it('starts and ends a slide at its time; a slider with nothing to show is left out', async () => {
    const at = (hours: number) => T0.add({ hours }).toString();
    await publish([slide({ when: { kind: 'dates', startsAt: at(1), endsAt: at(2) } })]);
    const memory = new PageSliderMemory(clock);
    const shown: number[] = [];
    for (const minutes of [0, 60, 119, 120]) {
      clock.set(T0.add({ minutes }));
      shown.push((await draw(null, memory)).length);
    }
    expect(shown).toEqual([0, 1, 1, 0]);
  });

  it('shows a slide limited to a category on it and its sub-categories, and one limited to a store on its page (PR 3.1)', async () => {
    const level2 = CATEGORIES[1]!.id;
    await publish([
      slide({ headline: 'Everywhere' }),
      slide({ headline: 'Level 2', show: { device: 'phone', categories: [level2], sellers: [] } }),
      slide({ headline: 'Store', show: { device: 'all', categories: [], sellers: [SELLER] } }),
    ]);
    const memory = new PageSliderMemory(clock);
    const on = async (place: { categorySlug?: string; sellerSlug?: string }) =>
      (
        await drawPageSliders(
          deps,
          buyer,
          await readPageSliders(deps, buyer, slotsOf(SLIDER)),
          null,
          memory,
          place,
        )
      )[0]!.slides.map((entry) => `${entry.headline}:${entry.device}`);
    expect(await on({})).toEqual(['Everywhere:all']);
    expect(await on({ categorySlug: 'level-1' })).toEqual(['Everywhere:all']);
    expect(await on({ categorySlug: 'level-4' })).toEqual(['Everywhere:all', 'Level 2:phone']);
    deps = {
      ...deps,
      siteTargets: {
        ...deps.siteTargets,
        sellerOfSlug: () => Promise.resolve({ id: SELLER }),
      },
    };
    expect(await on({ sellerSlug: 'halal-hub' })).toEqual(['Everywhere:all', 'Store:all']);
    // The cache key holds the place: the category page drawn before still has its own answer.
    expect(await on({ categorySlug: 'level-4' })).toEqual(['Everywhere:all', 'Level 2:phone']);
  });

  it("shows a slide's words in the buyer's language once reviewed, English until then", async () => {
    const first = slide({ label: 'New', buttonLabel: 'Shop', text: 'Fresh lamb' });
    const second = slide({
      picture: { ref: IMAGE, alt: 'Dates', focus: { x: 50, y: 50 }, phone: null, languages: [] },
    });
    await publish([first, second]);
    const key = (slideId: string, part: string) => `page.s-${SLIDER}.${slideId}.${part}`;
    translated = {
      [key(first.id, 'headline')]: 'سفره عید',
      [key(first.id, 'button')]: 'خرید',
      [key(second.id, 'alt')]: 'خرما',
    };
    const words = async (language: string | null) =>
      (await draw(language))[0]!.slides.map((entry) => [
        entry.label,
        entry.headline,
        entry.text,
        entry.buttonLabel,
        entry.image?.alt ?? null,
      ]);
    expect(await words('fa')).toEqual([
      ['New', 'سفره عید', 'Fresh lamb', 'خرید', null],
      [null, 'Eid table', null, null, 'خرما'],
    ]);
    expect((await words(null))[0]).toEqual(['New', 'Eid table', 'Fresh lamb', 'Shop', null]);
    translated = null;
    expect((await words('fa'))[1]).toEqual([null, 'Eid table', null, null, 'Dates']);
  });

  it("gives the picture of the buyer's language with its paths, and an empty text to decoration", async () => {
    const languages = [{ language: 'fa', ref: IMAGE_FA, alt: 'سفره عید' }];
    const focus = { x: 20, y: 70 };
    await publish([
      slide({
        style: 'picture-only',
        picture: { ref: IMAGE, alt: 'Eid table', focus, phone: null, languages },
      }),
      slide({ picture: { ref: 'meat', alt: null, focus, phone: null, languages: [] } }),
    ]);
    const pictures = async (language: string | null) =>
      (await draw(language))[0]!.slides.map((entry) => entry.image);
    const path = (image: string, size: string) =>
      `/storefront/slide-images/${code}/${image}/${size}`;
    expect(await pictures('fa')).toEqual([
      {
        ref: IMAGE_FA,
        alt: 'سفره عید',
        desktopUrl: path(IMAGE_FA, 'desktop'),
        desktopSmallUrl: path(IMAGE_FA, 'desktop-small'),
        focus,
        phone: null,
      },
      { ref: 'meat', alt: '', focus, phone: null },
    ]);
    expect((await pictures('ar'))[0]).toEqual({
      ref: IMAGE,
      alt: 'Eid table',
      desktopUrl: path(IMAGE, 'desktop'),
      desktopSmallUrl: path(IMAGE, 'desktop-small'),
      mobileUrl: path(IMAGE, 'mobile'),
      mobileSmallUrl: path(IMAGE, 'mobile-small'),
      focus,
      phone: null,
    });
  });

  it('gives the phone picture with its paths and focus, never beside a picture of another language', async () => {
    const phone = { ref: IMAGE_PHONE, focus: { x: 50, y: 10 } };
    const languages = [{ language: 'fa', ref: IMAGE_FA, alt: 'سفره عید' }];
    await publish([
      slide({
        style: 'picture-only',
        picture: { ref: IMAGE, alt: 'Eid table', focus: { x: 30, y: 40 }, phone, languages },
      }),
    ]);
    const image = async (language: string | null) => (await draw(language))[0]!.slides[0]!.image;
    const path = (picture: string, size: string) =>
      `/storefront/slide-images/${code}/${picture}/${size}`;
    expect((await image(null))?.phone).toEqual({
      ref: IMAGE_PHONE,
      alt: 'Eid table',
      focus: { x: 50, y: 10 },
      desktopUrl: path(IMAGE_PHONE, 'desktop'),
      desktopSmallUrl: path(IMAGE_PHONE, 'desktop-small'),
      mobileUrl: path(IMAGE_PHONE, 'mobile'),
      mobileSmallUrl: path(IMAGE_PHONE, 'mobile-small'),
    });
    expect(await image('fa')).toMatchObject({
      ref: IMAGE_FA,
      focus: { x: 30, y: 40 },
      phone: null,
    });
  });

  it('asks the owners again after a few seconds, never keeps a silent answer, and pauses at once', async () => {
    await publish([slide({ target: { kind: 'product', id: PRODUCT } })]);
    const memory = new PageSliderMemory(clock);
    products = null;
    expect(await hrefs(memory)).toEqual([]);
    products = new Map([[PRODUCT, { name: 'Lamb', categoryId: null, imageId: null }]]);
    expect(await hrefs(memory)).toEqual([`/p/lamb-${PRODUCT}`]);
    products = new Map();
    asked = 0;
    expect(await hrefs(memory)).toHaveLength(1);
    expect(asked).toBe(0);
    await store.setPaused(market, SLIDER, true, { at: T0, by: ADMIN });
    expect(await hrefs(memory)).toEqual([]);
    await store.setPaused(market, SLIDER, false, { at: T0, by: ADMIN });
    clock.set(T0.add({ milliseconds: SLIDER_FACTS_MS }));
    expect(await hrefs(memory)).toEqual([]);
  });

  it("never reads another Market's slider, and asks nobody for a page without one", async () => {
    await publish([slide({ target: { kind: 'product', id: PRODUCT } })]);
    const stranger = testCallContext(
      testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default'),
      'anonymous',
    );
    asked = 0;
    for (const context of [stranger, buyer]) {
      const slots = context === buyer ? slotsOf() : slotsOf(SLIDER);
      const read = await readPageSliders(deps, context, slots);
      expect(await drawPageSliders(deps, context, read, null)).toEqual([]);
    }
    expect(asked).toBe(0);
  });
});
