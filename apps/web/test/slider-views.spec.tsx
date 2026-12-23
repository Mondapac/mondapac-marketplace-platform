// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { CardsSlider } from '../src/slider/cards-slider.tsx';
import { HeroSlider } from '../src/slider/hero-slider.tsx';
import { edgesOf, fromStart } from '../src/slider/scroll-row.ts';
import { slidersOf } from '../src/storefront/slider-source.ts';
import type { SliderSlide, SliderView } from '../src/storefront/types.ts';

// The Peek and Cards views of the slider module (slider design v5, PR 2.1): what of the page
// answer is kept, how each view is drawn, and the shared base that moves every row of the site.

const SLIDER = '01990000-0000-7000-8000-0000000000b1';
const uuid = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

const rawSlide = (n: number) => ({
  id: uuid(n),
  style: 'beside',
  textSide: 'start',
  background: 'soft',
  image: { ref: 'fruits', alt: '' },
  label: null,
  headline: `Card ${n}`,
  text: null,
  buttonLabel: null,
  href: `/offers/${n}`,
  sponsored: false,
});
const raw = (view: string, count: number, over: Record<string, unknown> = {}) => ({
  id: SLIDER,
  view,
  display: {
    height: 'low',
    indicator: 'dots',
    autoplay: 'everywhere',
    seconds: 5,
    cardsPerView: 5,
    cardShape: 'round',
  },
  heading: { title: 'Cook this week', href: '/c/meals' },
  slides: Array.from({ length: count }, (_, n) => rawSlide(n + 1)),
  ...over,
});
const checked = (slider: unknown) =>
  slidersOf({ kind: 'page', page: { sliders: [slider] } }, null).get(SLIDER);

describe('a Peek or Cards slider of the page answer', () => {
  it('keeps the view, the row settings and the heading', () => {
    expect(checked(raw('cards', 3))).toMatchObject({
      view: 'cards',
      cardsPerView: 5,
      cardShape: 'round',
      heading: { title: 'Cook this week', href: '/c/meals' },
    });
  });

  it('keeps up to twelve cards, and eight slides of the other views', () => {
    expect(checked(raw('cards', 14))?.slides).toHaveLength(12);
    expect(checked(raw('peek', 14))?.slides).toHaveLength(8);
  });

  it('never lets a Peek or Cards slider move by itself', () => {
    expect(checked(raw('peek', 3))?.autoplay).toBe('off');
    expect(checked(raw('cards', 3))?.autoplay).toBe('off');
    expect(checked(raw('hero', 3))?.autoplay).toBe('everywhere');
  });

  it('drops a heading part that fails its check, and the heading of a Hero slider', () => {
    expect(
      checked(raw('cards', 3, { heading: { title: 'Fine', href: 'https://elsewhere.example' } }))
        ?.heading,
    ).toEqual({ title: 'Fine' });
    expect(checked(raw('cards', 3, { heading: { title: '', href: null } }))).not.toHaveProperty(
      'heading',
    );
    expect(checked(raw('hero', 3))).not.toHaveProperty('heading');
  });

  it('takes the defaults for row settings it cannot read', () => {
    expect(
      checked(raw('cards', 3, { display: { cardsPerView: 40, cardShape: 'star' } })),
    ).toMatchObject({ cardsPerView: 6, cardShape: 'square' });
  });
});

const slide = (n: number, over: Partial<SliderSlide> = {}): SliderSlide => ({
  id: `s${n}`,
  style: 'beside',
  textSide: 'start',
  background: 'soft',
  picture: { src: '/placeholders/fruits.jpg', alt: '' },
  headline: `Card ${n}`,
  text: `Text ${n}`,
  href: `/offers/${n}`,
  sponsored: false,
  ...over,
});
const view = (over: Partial<SliderView> = {}): SliderView => ({
  id: 'x',
  view: 'cards',
  height: 'medium',
  indicator: 'dots',
  autoplay: 'off',
  seconds: 7,
  cardsPerView: 4,
  cardShape: 'square',
  heading: { title: 'Cook this week', href: '/c/meals' },
  slides: [slide(1), slide(2), slide(3)],
  ...over,
});
const intl = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    {node}
  </NextIntlClientProvider>
);

let scrollBy = vi.fn();
beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: query === '(min-width: 900px)',
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  scrollBy = vi.fn();
  Element.prototype.scrollBy = scrollBy as never;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Makes the list hold more than it shows, as a browser would measure it. */
function overflowing(list: HTMLElement, scrollLeft = 0) {
  Object.defineProperty(list, 'scrollWidth', { configurable: true, value: 1200 });
  Object.defineProperty(list, 'clientWidth', { configurable: true, value: 600 });
  Object.defineProperty(list, 'scrollLeft', { configurable: true, value: scrollLeft });
  fireEvent.scroll(list);
}

describe('the Cards view', () => {
  it('is a named list of linked cards, with every card in the page before the script runs', () => {
    const html = renderToString(intl(<CardsSlider slider={view()} />));
    expect(html).toContain('Card 3');
    expect(html).not.toContain('<button');
    render(intl(<CardsSlider slider={view()} />));
    const row = screen.getByRole('region', { name: 'Cook this week' });
    expect(within(row).getByRole('heading', { level: 2, name: 'Cook this week' })).toBeTruthy();
    expect(within(row).getAllByRole('heading', { level: 3 })).toHaveLength(3);
    expect(screen.getByRole('link', { name: 'Card 2' }).getAttribute('href')).toBe('/offers/2');
    expect(screen.getByRole('link', { name: 'See all: Cook this week' }).getAttribute('href')).toBe(
      '/c/meals',
    );
    expect(row.getAttribute('data-shape')).toBe('square');
    expect(row.style.getPropertyValue('--slrow-per')).toBe('4');
  });

  it('adds Previous and More beside the title only while the row holds more than it shows', () => {
    render(intl(<CardsSlider slider={view()} />));
    expect(screen.queryByRole('button', { name: 'More cards' })).toBeNull();
    const list = document.querySelector<HTMLElement>('.slrow-track')!;
    act(() => overflowing(list));
    const previous = screen.getByRole('button', { name: 'Previous cards' });
    expect(previous.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(previous);
    expect(scrollBy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'More cards' }));
    expect(scrollBy).toHaveBeenCalledWith({ left: 540, behavior: 'smooth' });
  });

  it('names a picture-only card by its picture, and draws a card without a link or picture', () => {
    render(
      intl(
        <CardsSlider
          slider={view({
            heading: undefined,
            slides: [
              slide(1, {
                style: 'picture-only',
                picture: { src: '/placeholders/fruits.jpg', alt: 'Date Fest: boxes from $12' },
              }),
              Object.fromEntries(
                Object.entries(slide(2)).filter(([key]) => key !== 'picture' && key !== 'href'),
              ) as SliderSlide,
            ],
          })}
        />,
      ),
    );
    expect(screen.getByRole('link', { name: 'Date Fest: boxes from $12' })).toBeTruthy();
    // Without a title the row is named by its first card, and the cards' headlines are h2.
    expect(screen.getByRole('region', { name: 'Card 1' })).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(2);
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(document.querySelector('.slrow-head')).toBeNull();
  });
});

it('keeps the important point of a card picture in view in every card shape (slider 2.2)', () => {
  render(
    intl(
      <CardsSlider
        slider={view({ slides: [slide(1, { focus: { x: 20, y: 70 } }), slide(2), slide(3)] })}
      />,
    ),
  );
  const [first, second] = [...document.querySelectorAll<HTMLElement>('.scard-pic')];
  expect(first!.style.getPropertyValue('--fx')).toBe('20%');
  expect(first!.style.getPropertyValue('--fy')).toBe('70%');
  // A card without a point is cut around its centre.
  expect(second!.getAttribute('style')).toBeNull();
});

it('writes the offer line of a card that follows an offer (slider 1.5)', () => {
  render(
    intl(
      <CardsSlider
        slider={view({
          slides: [
            slide(1, {
              offer: {
                kind: 'price',
                price: { amount: 1200, currency: 'AUD' },
                was: { amount: 1500, currency: 'AUD' },
                from: false,
                endsAt: null,
                timeZone: 'Australia/Brisbane',
              },
            }),
            slide(2),
            slide(3),
          ],
        })}
      />,
    ),
  );
  expect(document.querySelectorAll('.scard .sld-offer')).toHaveLength(1);
  expect(screen.getByText(/Now/)).toBeTruthy();
});

describe('the Peek view', () => {
  const peek = (over: Partial<SliderView> = {}) =>
    view({ view: 'peek', heading: { title: 'Stores to try' }, ...over });

  it('has no dots, counter or pause button, and never moves by itself', () => {
    vi.useFakeTimers();
    render(intl(<HeroSlider slider={peek({ autoplay: 'everywhere' })} />));
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pause slideshow' })).toBeNull();
    act(() => void vi.advanceTimersByTime(30_000));
    expect(scrollBy).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('keeps every slide reachable, its headlines under the title', () => {
    render(intl(<HeroSlider slider={peek()} />));
    const section = screen.getByRole('region', { name: 'Stores to try' });
    expect(section.querySelectorAll('[inert]')).toHaveLength(0);
    expect(within(section).getAllByRole('heading', { level: 3 })).toHaveLength(3);
    expect(section.querySelector('.sld[data-view="peek"]')).not.toBeNull();
  });

  it('marks Previous at the first slide and Next at the last, and keeps focus on the arrow', () => {
    render(intl(<HeroSlider slider={peek()} />));
    const previous = screen.getByRole('button', { name: 'Previous slide' });
    const next = screen.getByRole('button', { name: 'Next slide' });
    expect(previous.getAttribute('aria-disabled')).toBe('true');
    next.focus();
    fireEvent.click(next);
    fireEvent.click(next);
    expect(next.getAttribute('aria-disabled')).toBe('true');
    expect((next as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(next);
    // A press at the end goes nowhere.
    fireEvent.click(next);
    expect(next.getAttribute('aria-disabled')).toBe('true');
    expect(previous.getAttribute('aria-disabled')).toBe('false');
  });
});

describe('the shared base of the rows', () => {
  const box = (left: number, right: number) =>
    ({ getBoundingClientRect: () => ({ left, right }) }) as unknown as Element;

  it('measures from the start edge in either direction', () => {
    const row = document.createElement('div');
    document.body.append(row);
    row.getBoundingClientRect = () => ({ left: 0, right: 1000 }) as DOMRect;
    expect(fromStart(row, box(200, 900))).toBe(200);
    row.setAttribute('dir', 'rtl');
    expect(fromStart(row, box(200, 900))).toBe(100);
    row.remove();
  });

  it('says where a row stands, and nothing while all of it shows', () => {
    const row = (scrollLeft: number, scrollWidth = 1200) =>
      ({ scrollLeft, scrollWidth, clientWidth: 600 }) as HTMLElement;
    expect(edgesOf(row(0, 600))).toBeNull();
    expect(edgesOf(row(0))).toEqual({ start: true, end: false });
    expect(edgesOf(row(300))).toEqual({ start: false, end: false });
    // Right to left, scrollLeft runs negative.
    expect(edgesOf(row(-600))).toEqual({ start: false, end: true });
  });
});

describe('slides for phones only or wide screens only (slider PR 3.1)', () => {
  const withDevices = () =>
    checked(
      raw('hero', 3, {
        slides: [
          { ...rawSlide(1), device: 'all' },
          { ...rawSlide(2), device: 'phone' },
          { ...rawSlide(3), device: 'desktop' },
        ],
      }),
    )!;

  it('keeps the device of each slide, and reads an unknown one as every screen', () => {
    expect(withDevices().slides.map((slide) => slide.device)).toEqual([
      undefined,
      'phone',
      'desktop',
    ]);
    const odd = checked(raw('hero', 1, { slides: [{ ...rawSlide(1), device: 'watch' }] }))!;
    expect(odd.slides[0]!.device).toBeUndefined();
  });

  it('draws a copy for phones and one for wide screens, each a whole slider', async () => {
    const { SliderByDevice } = await import('../src/slider/slider-by-device.tsx');
    const names = (slider: SliderView) => slider.slides.map((slide) => slide.headline).join(',');
    const html = renderToString(
      <SliderByDevice slider={withDevices()} draw={(slider) => <p>{names(slider)}</p>} />,
    );
    expect(html).toBe(
      '<div class="slider-phone"><p>Card 1,Card 2</p></div><div class="slider-wide"><p>Card 1,Card 3</p></div>',
    );
    const plain = checked(raw('hero', 2))!;
    expect(
      renderToString(<SliderByDevice slider={plain} draw={(slider) => <p>{names(slider)}</p>} />),
    ).toBe('<p>Card 1,Card 2</p>');
  });
});
