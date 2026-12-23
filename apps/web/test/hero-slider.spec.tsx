// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { HeroSlider } from '../src/slider/hero-slider.tsx';
import { homeFrom } from '../src/storefront/home-source.ts';
import { slotBody } from '../src/storefront/page-sections.ts';
import { slidersOf } from '../src/storefront/slider-source.ts';
import type { SliderSlide, SliderView } from '../src/storefront/types.ts';

// The slider module (slider design v5, PR 1.2): what of the page answer is drawn, and how the Hero
// view behaves: the buyer's first turn ends autoplay, reduced motion never starts it, only the first
// picture of the page is fetched at once, and a picture that fails leaves the text.

const MEDIA = 'https://media.example';
const SLIDER = '01990000-0000-7000-8000-0000000000b1';
const uuid = (n: number) => `01990000-0000-7000-8000-00000000000${n}`;
const PICTURE = uuid(9);
const PATH = `/storefront/slide-images/AU/${PICTURE}`;

const rawSlide = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(n),
  style: 'beside',
  textSide: 'start',
  background: 'soft',
  image: { ref: 'fruits', alt: '' },
  label: null,
  headline: `Headline ${n}`,
  text: `Text ${n}`,
  buttonLabel: `Go ${n}`,
  href: `/offers/${n}`,
  sponsored: false,
  ...over,
});
const raw = (slides: unknown[], over: Record<string, unknown> = {}) => ({
  id: SLIDER,
  view: 'hero',
  display: { height: 'medium', indicator: 'dots', autoplay: 'desktop', seconds: 5 },
  slides,
  ...over,
});
const pageBody = (sliders: unknown, slot = 'top', modules: unknown[] = []) => ({
  kind: 'page',
  page: {
    slots: [
      {
        key: slot,
        kind: 'modules',
        modules: [...modules, { id: 'p1', module: 'slider', config: { sliderId: SLIDER } }],
      },
    ],
    sliders,
  },
});
const checked = (slides: unknown[], over = {}) =>
  slidersOf(pageBody([raw(slides, over)]), MEDIA).get(SLIDER);

describe('the sliders of a page answer', () => {
  it('keeps checked slides with their texts, link and picture', () => {
    const slider = checked([
      rawSlide(1, {
        style: 'over',
        label: 'New',
        image: {
          ref: PICTURE,
          alt: 'Dates',
          desktopUrl: `${PATH}/desktop`,
          mobileUrl: `${PATH}/mobile`,
        },
      }),
    ])!;
    expect(slider).toMatchObject({ height: 'medium', autoplay: 'desktop', seconds: 5 });
    expect(slider.slides[0]).toMatchObject({
      style: 'over',
      label: 'New',
      headline: 'Headline 1',
      buttonLabel: 'Go 1',
      href: '/offers/1',
      picture: { src: `${MEDIA}${PATH}/desktop`, alt: 'Dates' },
    });
    expect(slider.slides[0]!.picture!.phone!.src).toBe(`${MEDIA}${PATH}/mobile`);
  });

  it.each([
    ['a link to another site', { href: 'https://evil.example' }],
    ['a protocol-relative link', { href: '//evil.example' }],
    ['markup in a text', { headline: '<b>Sale</b>' }],
    ['no headline', { headline: null }],
    ['an unknown style', { style: 'video' }],
    ['no word on who paid', { sponsored: undefined }],
    ['a picture-only slide without a description', { style: 'picture-only' }],
  ])('drops a slide with %s and keeps the others', (_, over) => {
    expect(checked([rawSlide(1, over), rawSlide(2)])!.slides.map((s) => s.id)).toEqual([uuid(2)]);
  });

  it('keeps the text on its colour when the picture is not one of ours', () => {
    const slide = checked([
      rawSlide(1, {
        style: 'over',
        image: {
          ref: PICTURE,
          alt: 'x',
          desktopUrl: `/storefront/slide-images/AU/${uuid(8)}/desktop`,
        },
      }),
    ])!.slides[0]!;
    expect(slide.picture).toBeUndefined();
    expect(slide.style).toBe('beside');
  });

  it('is empty for a slider with no slide, a view this site does not draw, or another shape', () => {
    expect(checked([])).toBeUndefined();
    expect(checked([rawSlide(1)], { view: 'carousel' })).toBeUndefined();
    for (const sliders of [undefined, null, 'x', [null], [{ id: SLIDER }]]) {
      expect(slidersOf(pageBody(sliders), MEDIA).size).toBe(0);
    }
  });

  it('gives a phone its own picture and keeps the points that stay in view (2.2)', () => {
    const TALL = uuid(7);
    const tall = `/storefront/slide-images/AU/${TALL}`;
    const slide = checked([
      rawSlide(1, {
        style: 'over',
        image: {
          ref: PICTURE,
          alt: 'Dates',
          desktopUrl: `${PATH}/desktop`,
          mobileUrl: `${PATH}/mobile`,
          focus: { x: 20, y: 80 },
          phone: { ref: TALL, alt: 'Dates', focus: { x: 60, y: 10 }, mobileUrl: `${tall}/mobile` },
        },
      }),
    ])!.slides[0]!;
    // The phone picture wins over the tall size of the main upload.
    expect(slide.picture!.phone!.src).toBe(`${MEDIA}${tall}/mobile`);
    expect(slide.focus).toEqual({ x: 20, y: 80 });
    expect(slide.phoneFocus).toEqual({ x: 60, y: 10 });
  });

  it.each([
    [
      'a phone picture that is not one of ours',
      { mobileUrl: `/storefront/slide-images/AU/${uuid(8)}/mobile` },
    ],
    [
      'a phone picture without its tall size',
      { desktopUrl: `/storefront/slide-images/AU/${uuid(7)}/desktop` },
    ],
  ])('keeps the main picture on a phone for %s', (_, phone) => {
    const slide = checked([
      rawSlide(1, {
        style: 'over',
        image: {
          ref: PICTURE,
          alt: 'Dates',
          desktopUrl: `${PATH}/desktop`,
          focus: { x: 101, y: 'top' },
          phone: { ref: uuid(7), alt: 'Dates', focus: { x: 1, y: 2 }, ...phone },
        },
      }),
    ])!.slides[0]!;
    expect(slide.picture!.phone).toBeUndefined();
    // A point outside the picture is the centre.
    expect(slide.focus).toBeUndefined();
    expect(slide.phoneFocus).toBeUndefined();
  });

  it('stands still when the answer does not say how it moves', () => {
    expect(checked([rawSlide(1)], { display: null })).toMatchObject({
      autoplay: 'off',
      indicator: 'dots',
      seconds: 7,
    });
  });
});

describe('the slider on a page', () => {
  const failed = { kind: 'failed' } as const;
  const home = (body: unknown, options = {}) =>
    homeFrom(
      { page: { kind: 'ok', body }, tree: failed, shelves: new Map() },
      null,
      MEDIA,
      undefined,
      options,
    ).sections;

  it('is drawn where it is placed and opens the page when it is first', () => {
    expect(home(pageBody([raw([rawSlide(1)])]))).toMatchObject([{ kind: 'slider', first: true }]);
    expect(home(pageBody([raw([rawSlide(1)])]), { opensPage: false })[0]).not.toHaveProperty(
      'first',
    );
  });

  it('leaves no gap when the answer has no slider for it', () => {
    expect(home(pageBody([]))).toEqual([]);
  });

  it('keeps a banner where it is placed instead of making it the hero', () => {
    const banner = { id: 'b1', module: 'banner', config: { title: 'Eid', href: '/offers' } };
    expect(home(pageBody([raw([rawSlide(1)])], 'top', [banner])).map((s) => s.kind)).toEqual([
      'promos',
      'slider',
    ]);
    // A slider the answer leaves out (paused, nothing to show now) still keeps the banner a
    // banner: the old stand-in hero is only for a page that holds no slider (slider PR 1.4).
    expect(home(pageBody([], 'top', [banner])).map((s) => s.kind)).toEqual(['promos']);
  });

  it('travels with the body of one slot of another page', () => {
    const body = slotBody(pageBody([raw([rawSlide(1)])]), 'top', []);
    expect(body.kind === 'ok' && slidersOf(body.body, MEDIA).size).toBe(1);
  });
});

let media: Record<string, boolean> = {};
beforeEach(() => {
  media = { '(min-width: 900px)': true };
  window.matchMedia = ((query: string) => ({
    matches: media[query] ?? false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollBy = vi.fn() as never;
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const slide = (n: number, over: Partial<SliderSlide> = {}): SliderSlide => ({
  id: `s${n}`,
  style: 'over',
  textSide: 'start',
  background: 'dark',
  picture: { src: '/placeholders/fruits.jpg', alt: `Picture ${n}` },
  headline: `Headline ${n}`,
  buttonLabel: `Go ${n}`,
  href: `/offers/${n}`,
  sponsored: false,
  ...over,
});
const view = (over: Partial<SliderView> = {}): SliderView => ({
  id: 'x',
  view: 'hero',
  height: 'medium',
  cardsPerView: 4,
  cardShape: 'square',
  indicator: 'dots',
  autoplay: 'desktop',
  seconds: 5,
  slides: [slide(1), slide(2), slide(3)],
  ...over,
});
const wrap = (slider: SliderView, first = true) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <HeroSlider slider={slider} first={first} />
  </NextIntlClientProvider>
);
const slides = () => [...document.querySelectorAll<HTMLElement>('.sld-slide')];
const current = () => slides().findIndex((s) => !s.hasAttribute('inert'));
const tick = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe('the Hero view', () => {
  it('has every slide and no control in the page before the script runs', () => {
    const html = renderToString(wrap(view()));
    expect(html).toContain('Headline 3');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('inert');
  });

  it('tells the picture which point stays in view, on a phone too', () => {
    render(
      wrap(
        view({
          slides: [slide(1, { focus: { x: 20, y: 80 }, phoneFocus: { x: 60, y: 10 } }), slide(2)],
        }),
      ),
    );
    const [first, second] = [...document.querySelectorAll<HTMLElement>('.sld-pic')];
    expect(first!.style.getPropertyValue('--fx')).toBe('20%');
    expect(first!.style.getPropertyValue('--fy')).toBe('80%');
    expect(first!.style.getPropertyValue('--pfx')).toBe('60%');
    expect(first!.style.getPropertyValue('--pfy')).toBe('10%');
    expect(second!.getAttribute('style')).toBeNull();
  });

  it('fetches only the first picture at once, and only where the slider opens the page', () => {
    render(wrap(view()));
    const loading = () =>
      [...document.querySelectorAll('img')].map((i) => i.getAttribute('loading'));
    expect(loading()).toEqual(['eager', 'lazy', 'lazy']);
    cleanup();
    render(wrap(view(), false));
    expect(loading()).toEqual(['lazy', 'lazy', 'lazy']);
  });

  it('moves every `seconds`, and never again by itself once the buyer turned a slide', () => {
    render(wrap(view()));
    tick(5000);
    expect(current()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(current()).toBe(2);
    tick(60_000);
    expect(current()).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'Start slideshow' }));
    tick(5000);
    expect(current()).toBe(0);
  });

  it('waits while the pointer is on it', () => {
    render(wrap(view()));
    fireEvent.mouseEnter(document.querySelector('.sld')!);
    tick(20_000);
    expect(current()).toBe(0);
  });

  it.each([
    ['on a phone, when set to move on desktops', { '(min-width: 900px)': false }, 'desktop'],
    ['with reduced motion', { '(prefers-reduced-motion: reduce)': true }, 'everywhere'],
    ['when switched off', {}, 'off'],
  ] as const)('does not move, and has no pause button, %s', (_, queries, autoplay) => {
    media = { ...media, ...queries };
    render(wrap(view({ autoplay })));
    tick(30_000);
    expect(current()).toBe(0);
    expect(screen.queryByRole('button', { name: 'Pause slideshow' })).toBeNull();
  });

  it('starts its controls with the pause button', () => {
    render(wrap(view()));
    expect(screen.getAllByRole('button')[0]!.getAttribute('aria-label')).toBe('Pause slideshow');
  });

  it('draws the slides as titles or as a counter', () => {
    render(wrap(view({ indicator: 'titles' })));
    fireEvent.click(screen.getByRole('tab', { name: 'Headline 2' }));
    expect(current()).toBe(1);
    cleanup();
    render(wrap(view({ indicator: 'counter' })));
    expect(screen.queryByRole('tab')).toBeNull();
    expect(document.querySelector('.sld-count')!.textContent).toBe('1 of 3');
  });

  it('brings the current title into view in its own row, on both sides', () => {
    render(wrap(view({ indicator: 'titles' })));
    const row = screen.getByRole('tablist');
    const place = (el: Element, left: number, right: number) => {
      el.getBoundingClientRect = () => ({ left, right }) as DOMRect;
    };
    const moved = vi.fn();
    row.scrollBy = moved as never;
    const [one, two, three] = screen.getAllByRole('tab');
    place(row, 0, 300);
    place(one!, -120, 60);
    place(two!, 60, 240);
    place(three!, 240, 420);
    fireEvent.click(two!);
    expect(moved).not.toHaveBeenCalled();
    fireEvent.click(three!);
    expect(moved).toHaveBeenLastCalledWith({ left: 120, behavior: 'smooth' });
    fireEvent.click(one!);
    expect(moved).toHaveBeenLastCalledWith({ left: -120, behavior: 'smooth' });
  });

  it('leaves the text on the slide colour when its picture fails', () => {
    render(wrap(view({ slides: [slide(1)] })));
    fireEvent.error(document.querySelector('img')!);
    expect(document.querySelector('img')).toBeNull();
    expect(slides()[0]!.dataset.style).toBe('text');
    expect(screen.getByRole('link', { name: 'Headline 1' })).not.toBeNull();
  });

  it('names a picture-only slide by its description, also when the picture fails', () => {
    render(
      wrap(view({ slides: [slide(1, { style: 'picture-only', headline: undefined as never })] })),
    );
    expect(within(slides()[0]!).getByRole('link', { name: 'Picture 1' })).not.toBeNull();
    fireEvent.error(document.querySelector('img')!);
    expect(within(slides()[0]!).getByRole('link', { name: 'Picture 1' })).not.toBeNull();
  });

  it('draws one slide without controls and says who paid for it', () => {
    render(wrap(view({ slides: [slide(1, { sponsored: true })] })));
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Sponsored')).not.toBeNull();
  });
});

describe('the offer line of a slide that follows an offer (PR 1.5)', () => {
  const special = {
    kind: 'price',
    price: { amount: '1250', currency: 'AUD' },
    was: { amount: '1500', currency: 'AUD' },
    from: true,
    taxInclusive: true,
    endsAt: '2026-12-31T14:00:00Z',
    timeZone: 'Australia/Brisbane',
  };
  const reward = {
    kind: 'reward',
    reward: { kind: 'percent', bps: 1000 },
    cap: { amount: '2000', currency: 'NZD' },
    minSpend: { amount: '5000', currency: 'NZD' },
    audience: 'first-order',
    returningMinDays: null,
    oncePerCustomer: true,
    limitedAreas: false,
    limitedItems: true,
    endsAt: null,
    timeZone: 'Pacific/Auckland',
  };

  it('keeps a checked line, and only the line goes when it is unclear', () => {
    expect(checked([rawSlide(1, { offer: special })])!.slides[0]!.offer).toEqual({
      kind: 'price',
      price: { amount: 1250, currency: 'AUD' },
      was: { amount: 1500, currency: 'AUD' },
      from: true,
      endsAt: '2026-12-31T14:00:00Z',
      timeZone: 'Australia/Brisbane',
    });
    // A price without its tax is never shown.
    expect(
      checked([rawSlide(1, { offer: { ...special, taxInclusive: false } })])!.slides[0]!.offer,
    ).toBeUndefined();
    // A was price at or under the price, or in another currency, is never shown.
    for (const was of [
      { amount: '1250', currency: 'AUD' },
      { amount: '9999', currency: 'NZD' },
    ]) {
      expect(
        checked([rawSlide(1, { offer: { ...special, was } })])!.slides[0]!.offer,
      ).toMatchObject({
        was: null,
      });
    }
    for (const bad of [
      { ...special, price: { amount: '-1', currency: 'AUD' } },
      { ...special, price: { amount: 1250, currency: 'AUD' } },
      { ...special, endsAt: 'soon' },
      { ...special, endsAt: '2026-99-99T00:00:00Z' },
      { ...special, timeZone: 'Mars/Olympus' },
      { ...special, timeZone: '<b>' },
      { ...reward, reward: { kind: 'percent', bps: 0 } },
      { ...reward, audience: 'staff' },
      { ...reward, oncePerCustomer: 'yes' },
      { kind: 'html', text: '<a href="x">' },
    ]) {
      const slide = checked([rawSlide(1, { offer: bad })])!.slides[0]!;
      expect(slide.headline).toBe('Headline 1');
      expect(slide.offer).toBeUndefined();
    }
    // A picture-only slide says its offer in its picture.
    const only = checked([
      rawSlide(1, {
        style: 'picture-only',
        image: { ref: 'fruits', alt: 'Fruit' },
        offer: special,
      }),
    ])!.slides[0]!;
    expect(only.offer).toBeUndefined();
  });

  it('writes the special price, the struck was price and the end in the offer zone', () => {
    const slider = checked([rawSlide(1, { offer: special })])!;
    render(wrap(slider));
    const line = document.querySelector<HTMLElement>('.sld-offer')!;
    expect(line.textContent).toContain('From A$12.50');
    expect(line.querySelector('s')!.textContent).toBe('Was A$15.00');
    // 14:00 UTC on 31 Dec is midnight 1 Jan in Brisbane: the last day is 31 Dec.
    expect(line.textContent).toContain('Ends Dec 31, 2026');
  });

  it('writes a reward with every condition a buyer must be told', () => {
    const slider = checked([rawSlide(1, { offer: reward })])!;
    render(wrap(slider));
    const line = document.querySelector<HTMLElement>('.sld-offer')!;
    expect(line.querySelector('b')!.textContent).toBe('10% off');
    for (const part of [
      'up to NZ$20.00',
      'on orders of NZ$50.00 or more',
      'first order only',
      'once per customer',
      'selected items only',
    ]) {
      expect(line.textContent).toContain(part);
    }
    expect(line.textContent).not.toContain('Ends');
  });

  it('names the days of a returning-customer offer', () => {
    const slider = checked([
      rawSlide(1, { offer: { ...reward, audience: 'returning', returningMinDays: 60 } }),
    ])!;
    render(wrap(slider));
    expect(document.querySelector('.sld-offer')!.textContent).toContain(
      'for customers with no order in 60 days',
    );
  });
});
