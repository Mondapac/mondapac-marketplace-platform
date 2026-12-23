import { Temporal } from '@mondapac/shared-kernel';
import { linkPath, PREPARED_SEARCHES, showNow, type ServedPlacement } from './slide-public';
import {
  moveSlides,
  slideOfBanner,
  targetOfLink,
  type MovingBanner,
  type MovingSlide,
  type MovingVersion,
} from './slide-move';
import { slideStatuses, type SliderDocument } from './sliders';
import type { SlideContent, SlideLink } from './slides';

// The move of today's slides (slider PR 1.4), checked against what today's slider shows: at every
// moment of the slides' windows, the slides Home top shows, their order, words and links are those
// `showNow` and `linkPath` gave the site. The only differences are on purpose and named: a link to
// a page buyers cannot open yet is switched off, and the old banner shows only while no slide does.

const T0 = Temporal.Instant.from('2026-12-23T00:00:00Z');
const days = (n: number) => T0.add({ hours: 24 * n });
let n = 0;
const id = () => `01990000-0000-7000-8000-${(n += 1).toString(16).padStart(12, '0')}`;

const content = (over: Partial<SlideContent> = {}): SlideContent => ({
  title: 'Eid table',
  body: 'Lamb, dates and sweets',
  ctaLabel: 'Shop now',
  image: { ref: 'meat', alt: '', decorative: true },
  textPosition: 'start',
  textTone: 'dark',
  link: { type: 'category', id: '01990000-0000-7000-8000-0000000000c1' },
  ...over,
});

const version = (
  over: Partial<MovingVersion> & { readonly sortOrder?: number; readonly position?: string } = {},
): MovingVersion => ({
  content: content(),
  startsAt: T0,
  endsAt: days(30),
  pinned: false,
  sponsored: false,
  placements: [
    { position: over.position ?? 'home.hero', sortOrder: over.sortOrder ?? 0, autoplay: false },
  ],
  ...over,
});

const approved = (live: MovingVersion, over: Partial<MovingSlide> = {}): MovingSlide => ({
  id: id(),
  kind: 'link',
  state: 'approved',
  live,
  draft: null,
  sortOrders: new Map(),
  ...over,
});

const homeOf = (moved: ReturnType<typeof moveSlides>) =>
  moved.find((slider) => slider.position === 'home.hero');

/** What today's site showed at `at`: ids in order, with the address of each. */
function oldShown(slides: readonly MovingSlide[], at: Temporal.Instant) {
  const placements: ServedPlacement[] = slides
    .filter((slide) => slide.state === 'approved' && slide.live !== null)
    .flatMap((slide) =>
      slide
        .live!.placements.filter((placement) => placement.position === 'home.hero')
        .map((placement) => ({
          placementId: `${slide.id}-p`,
          slideId: slide.id,
          kind: slide.kind,
          liveVersionId: slide.id,
          scope: 'all' as const,
          scopeId: null,
          includeSubcategories: false,
          sortOrder: slide.sortOrders.get('home.hero') ?? placement.sortOrder,
          autoplay: placement.autoplay,
          startsAt: slide.live!.startsAt,
          endsAt: slide.live!.endsAt,
          pinned: slide.live!.pinned,
          sponsored: slide.live!.sponsored,
        })),
    );
  const lookups = {
    categories: new Map([['01990000-0000-7000-8000-0000000000c1', '/c/meat']]),
    products: new Set<string>(),
    sellers: new Map<string, string>(),
    pages: new Map<string, string>(),
  };
  const byId = new Map(slides.map((slide) => [slide.id, slide]));
  return showNow(placements, at).map((placement) => {
    const link = byId.get(placement.slideId)!.live!.content.link;
    return {
      id: placement.slideId,
      title: byId.get(placement.slideId)!.live!.content.title,
      href: link === null ? null : linkPath(link, lookups),
    };
  });
}

/** What Home top shows at `at`: the live slides of the published version, in its order. */
function newShown(document: SliderDocument, off: readonly string[], at: Temporal.Instant) {
  const links = new Map(document.slides.map((slide) => [slide.id, 'live' as const]));
  const statuses = slideStatuses(document, new Set(off), links, at);
  return document.slides
    .filter((slide) => statuses.get(slide.id) === 'live')
    .map((slide) => ({
      id: slide.id,
      title: slide.headline,
      href:
        slide.target === null
          ? null
          : slide.target.kind === 'category'
            ? '/c/meat'
            : slide.target.kind === 'site-page'
              ? `/${slide.target.key}`
              : `?${slide.target.kind}`,
    }));
}

describe("moving today's slides into sliders", () => {
  it('shows the same slides, in the same order, with the same links at every moment', () => {
    const slides = [
      approved(version({ sortOrder: 2, startsAt: days(2), endsAt: days(20) })),
      approved(version({ sortOrder: 1 })),
      approved(version({ pinned: true, sortOrder: 9, endsAt: days(10) })),
      // A reorder after the approval: the projection's order wins over the version's.
      approved(version({ sortOrder: 0, startsAt: days(1) }), {
        sortOrders: new Map([['home.hero', 5]]),
      }),
      approved(
        version({ content: content({ link: { type: 'search', id: 'specials' }, title: 'Deals' }) }),
      ),
      approved(version({ content: content({ link: null, ctaLabel: null, title: 'No link' }) })),
      // Ended: stays behind.
      approved(version({ startsAt: days(-40), endsAt: days(-1) })),
    ];
    const home = homeOf(moveSlides(slides, null, T0))!;
    expect(home.name).toBe('Home top');
    expect(home.draft).toBeNull();
    expect(home.published!.slides).toHaveLength(6);
    for (const at of [T0, days(1), days(2), days(5), days(12), days(25), days(31)]) {
      expect(newShown(home.published!, home.off, at)).toEqual(oldShown(slides, at));
    }
    expect(PREPARED_SEARCHES.specials).toBe('/offers');
  });

  it('switches a paused slide off, keeps a never-approved slide and a waiting edit in the draft', () => {
    const paused = approved(version({ sortOrder: 1 }), { state: 'paused' });
    const live = approved(version({ sortOrder: 2 }));
    const edited = approved(version({ sortOrder: 3 }), {
      draft: version({ sortOrder: 3, content: content({ title: 'Edited' }) }),
    });
    const neverApproved: MovingSlide = {
      ...approved(version({ sortOrder: 4 })),
      state: 'draft',
      live: null,
      draft: version({ sortOrder: 4, content: content({ title: 'New' }) }),
    };
    const home = homeOf(moveSlides([paused, live, edited, neverApproved], null, T0))!;
    expect(home.published!.slides.map((slide) => slide.id)).toEqual([
      paused.id,
      live.id,
      edited.id,
    ]);
    expect(home.off).toEqual([paused.id]);
    expect(home.published!.slides[2]!.headline).toBe('Eid table');
    expect(home.draft!.slides.map((slide) => slide.headline)).toEqual([
      'Eid table',
      'Eid table',
      'Edited',
      'New',
    ]);
    // Paused today: nothing shown; the switched-off slide is not live in Home top either.
    expect(newShown(home.published!, home.off, T0).map((slide) => slide.id)).toEqual([
      live.id,
      edited.id,
    ]);
  });

  it('keeps the words, picture, side, tone and dates of a slide', () => {
    const slide = approved(
      version({
        sponsored: true,
        content: content({
          textPosition: 'end',
          textTone: 'light',
          image: {
            ref: '01990000-0000-7000-8000-0000000000a1',
            alt: 'A lamb roast',
            decorative: false,
          },
        }),
      }),
    );
    const moved = homeOf(moveSlides([slide], null, T0))!.published!.slides[0]!;
    expect(moved).toEqual({
      id: slide.id,
      style: 'over',
      textSide: 'end',
      background: 'dark',
      picture: {
        ref: '01990000-0000-7000-8000-0000000000a1',
        alt: 'A lamb roast',
        focus: { x: 50, y: 50 },
        phone: null,
        languages: [],
      },
      label: null,
      headline: 'Eid table',
      text: 'Lamb, dates and sweets',
      buttonLabel: 'Shop now',
      target: { kind: 'category', id: '01990000-0000-7000-8000-0000000000c1' },
      when: { kind: 'dates', startsAt: T0.toString(), endsAt: days(30).toString() },
      show: { device: 'all', categories: [], sellers: [] },
      sponsored: true,
    });
  });

  it('maps every old link to its target, and switches off a page buyers cannot open yet', () => {
    const uuid = '01990000-0000-7000-8000-0000000000d1';
    const cases: [SlideLink, unknown][] = [
      [
        { type: 'category', id: uuid },
        { kind: 'category', id: uuid },
      ],
      [
        { type: 'product', id: uuid },
        { kind: 'product', id: uuid },
      ],
      [
        { type: 'seller', id: uuid },
        { kind: 'seller', id: uuid },
      ],
      [
        { type: 'page', id: uuid },
        { kind: 'landing-page', id: uuid },
      ],
      [
        { type: 'search', id: 'specials' },
        { kind: 'site-page', key: 'offers' },
      ],
      [
        { type: 'search', id: 'express' },
        { kind: 'site-page', key: 'express' },
      ],
      [{ type: 'search', id: 'unknown' }, null],
    ];
    for (const [link, target] of cases) expect(targetOfLink(link)).toEqual(target);
    const express = approved(
      version({ content: content({ link: { type: 'search', id: 'express' } }) }),
    );
    expect(homeOf(moveSlides([express], null, T0))!.off).toEqual([express.id]);
  });

  it('makes a slider for each other position, and nothing for a position with no slide', () => {
    const slides = [
      approved(version({ position: 'home.mid' })),
      approved(version({ position: 'category.top' })),
      approved(version({ position: 'category.top', sortOrder: 1 })),
    ];
    const moved = moveSlides(slides, null, T0);
    expect(
      moved.map((slider) => [slider.position, slider.name, slider.published!.slides.length]),
    ).toEqual([
      ['home.mid', 'Home middle (from Slides)', 1],
      ['category.top', 'Category top (from Slides)', 2],
    ]);
  });

  it('turns the first banner into the fallback, shown only while no slide is', () => {
    const banner: MovingBanner = {
      slideId: '01990000-0000-7000-8000-0000000000b0',
      title: 'Ramadan specials on dates and sweets for the whole family table',
      subtitle: 'Fresh from local sellers',
      ctaLabel: 'Shop the specials this week now',
      image: { ref: 'fruits', alt: 'Fruit bowl' },
      textPlacement: 'over',
      textAlign: 'center',
      target: { kind: 'site-page', key: 'offers' },
    };
    const fallback = slideOfBanner(banner)!;
    // Cut to the slide's limits, as the site cut the banner when it stood in for the slider.
    expect(fallback.headline).toHaveLength(60);
    expect(fallback.buttonLabel).toHaveLength(24);
    expect(fallback).toMatchObject({ style: 'over', textSide: 'center', when: { kind: 'always' } });
    const slide = approved(version({ startsAt: days(3), endsAt: days(6) }));
    const home = homeOf(moveSlides([slide], banner, T0))!;
    expect(home.published!.fallbackSlideId).toBe(banner.slideId);
    expect(newShown(home.published!, home.off, T0).map((s) => s.id)).toEqual([banner.slideId]);
    expect(newShown(home.published!, home.off, days(4)).map((s) => s.id)).toEqual([slide.id]);
    // With no slide at all, the banner alone makes Home top.
    expect(homeOf(moveSlides([], banner, T0))!.published!.slides).toEqual([fallback]);
    expect(slideOfBanner({ ...banner, title: ' ' })).toBeNull();
  });

  it('leaves behind a slide whose words a slider refuses, and keeps at most 30', () => {
    const slides = Array.from({ length: 32 }, (_, index) =>
      approved(version({ sortOrder: index })),
    );
    const home = homeOf(moveSlides(slides, null, T0))!;
    expect(home.published!.slides).toHaveLength(30);
    expect(home.skipped).toBe(2);
    const refused = approved(version({ content: content({ title: 'x'.repeat(61) }) }));
    expect(moveSlides([refused], null, T0)).toEqual([]);
  });
});
