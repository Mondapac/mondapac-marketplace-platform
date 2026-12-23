// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { parseStorefrontApiConfig, type StorefrontApiConfig } from '../src/storefront/config.ts';
import { isSessionPathAllowed, relaySession } from '../src/storefront/session-relay.ts';
import {
  createSliderReporter,
  PHONE_QUERY,
  SLIDER_EVENTS_PATH,
  SLIDER_FLUSH_DELAY_MS,
  sliderBatches,
} from '../src/storefront/slider-stats.ts';
import type { SliderSlide, SliderView } from '../src/storefront/types.ts';

// The slider counts of the buyer site (slider PR 4.1): the events are batched within the API's
// limits and sent through the relay with no cookie, with the screen class; Global Privacy Control
// sends nothing; a slide is reported seen once when half of it is on screen, and clicked through its
// link; a preview counts nothing.

const id = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const SLIDER = id(0xb1);
const OTHER = id(0xb2);
const S1 = id(0xa1);
const S2 = id(0xa2);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('slider event batches', () => {
  it('drops repeats and malformed ids, and keeps 32 events and 6 sliders per request', () => {
    expect(
      sliderBatches([
        { sliderId: SLIDER, slideId: S1, type: 'impression' },
        { sliderId: SLIDER.toUpperCase(), slideId: S1, type: 'impression' },
        { sliderId: 'x', slideId: S1, type: 'click' },
        { sliderId: SLIDER, slideId: 's2', type: 'click' },
        { sliderId: SLIDER, slideId: S1, type: 'click' },
      ]),
    ).toEqual([
      [
        { sliderId: SLIDER, slideId: S1, type: 'impression' },
        { sliderId: SLIDER, slideId: S1, type: 'click' },
      ],
    ]);
    const seven = Array.from({ length: 7 }, (_, n) => ({
      sliderId: id(0xe0 + n),
      slideId: S1,
      type: 'impression' as const,
    }));
    expect(sliderBatches(seven).map((batch) => batch.length)).toEqual([6, 1]);
    const many = Array.from({ length: 33 }, (_, n) => ({
      sliderId: SLIDER,
      slideId: id(0x100 + n),
      type: 'impression' as const,
    }));
    expect(sliderBatches(many).map((batch) => batch.length)).toEqual([32, 1]);
  });
});

describe('the slider reporter', () => {
  const setup = (privacyControl = false, device: 'phone' | 'desktop' = 'phone') => {
    const sent: { path: string; init: RequestInit }[] = [];
    let pending: (() => void) | null = null;
    const reporter = createSliderReporter(
      (path, init) => {
        sent.push({ path, init });
        return Promise.resolve();
      },
      { privacyControl, device: () => device, schedule: (run) => (pending = run) },
    );
    return { sent, reporter, tick: () => pending?.() };
  };

  it('waits for the page’s other seen slides, then sends one request with the screen class and no cookie', () => {
    const { sent, reporter, tick } = setup();
    reporter.report({ sliderId: SLIDER, slideId: S1, type: 'impression' });
    reporter.report({ sliderId: OTHER, slideId: S2, type: 'impression' });
    expect(sent).toEqual([]);
    tick();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.path).toBe(SLIDER_EVENTS_PATH);
    expect(sent[0]!.init).toMatchObject({ method: 'POST', credentials: 'omit', keepalive: true });
    expect(JSON.parse(sent[0]!.init.body as string)).toEqual({
      device: 'phone',
      events: [
        { sliderId: SLIDER, slideId: S1, type: 'impression' },
        { sliderId: OTHER, slideId: S2, type: 'impression' },
      ],
    });
  });

  it('sends a click at once, with what was waiting', () => {
    const { sent, reporter } = setup(false, 'desktop');
    reporter.report({ sliderId: SLIDER, slideId: S1, type: 'impression' });
    reporter.report({ sliderId: SLIDER, slideId: S1, type: 'click' });
    const body = JSON.parse(sent[0]!.init.body as string) as { device: string; events: unknown[] };
    expect(body.device).toBe('desktop');
    expect(body.events).toHaveLength(2);
  });

  it('sends nothing with Global Privacy Control', () => {
    const { sent, reporter, tick } = setup(true);
    reporter.report({ sliderId: SLIDER, slideId: S1, type: 'impression' });
    reporter.report({ sliderId: SLIDER, slideId: S1, type: 'click' });
    tick();
    expect(sent).toEqual([]);
  });
});

describe('the relay of the slider counts', () => {
  const SECRET = Buffer.alloc(32, 7).toString('base64');
  const CONFIG = parseStorefrontApiConfig({
    API_BASE_URL: 'http://localhost:3000',
    STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU',
    BFF_CLIENT_ADDRESS_KEY_ID: 'storefront',
    BFF_CLIENT_ADDRESS_SECRET: SECRET,
  }) as StorefrontApiConfig;

  it('allows only POST engagement/sliders', () => {
    expect(isSessionPathAllowed('POST', ['engagement', 'sliders'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['engagement', 'sliders'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['engagement', 'sliders', 'x'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['engagement', 'admin', 'slider-stats'])).toBe(false);
  });

  it('passes the body and Sec-GPC on, and no cookie either way', async () => {
    const calls: { url: string; headers: Headers; body: unknown }[] = [];
    const fetchImpl = vi.fn((url: string, init: RequestInit) => {
      calls.push({ url, headers: new Headers(init.headers), body: init.body });
      return Promise.resolve(
        new Response(null, {
          status: 204,
          headers: { 'set-cookie': '__Host-session-customer-AU=zzz; Path=/; Secure; HttpOnly' },
        }),
      );
    }) as unknown as typeof fetch;
    const body = JSON.stringify({
      device: 'phone',
      events: [{ sliderId: SLIDER, slideId: S1, type: 'impression' }],
    });
    const request = new Request('http://storefront.localhost:3003/api/engagement/sliders', {
      method: 'POST',
      headers: {
        host: 'storefront.localhost:3003',
        'x-mp-client-address': '203.0.113.9',
        origin: 'http://storefront.localhost:3003',
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
        'sec-gpc': '1',
        cookie: '__Host-session-customer-AU=abc; __Host-cart-guest-AU=def',
      },
      body,
      duplex: 'half',
    } as RequestInit);
    const response = await relaySession(
      CONFIG,
      request,
      ['engagement', 'sliders'],
      fetchImpl,
      () => undefined,
    );
    expect(response.status).toBe(204);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://localhost:3000/engagement/sliders');
    expect(calls[0]!.headers.get('cookie')).toBeNull();
    expect(calls[0]!.headers.get('sec-gpc')).toBe('1');
    expect(calls[0]!.body).toBe(body);
  });
});

describe('the Hero view counts its slides', () => {
  /** What the slide counter observes (links observe too: Next prefetches them). */
  let observed: Element[];
  let observers: IntersectionObserverCallback[];
  let fetchMock: ReturnType<typeof vi.fn>;
  let phone: boolean;

  beforeEach(() => {
    observed = [];
    observers = [];
    phone = true;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        #callback: IntersectionObserverCallback;
        constructor(callback: IntersectionObserverCallback) {
          this.#callback = callback;
        }
        observe(element: Element) {
          if (!element.hasAttribute('data-slide-id')) return;
          observed.push(element);
          if (!observers.includes(this.#callback)) observers.push(this.#callback);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    window.matchMedia = ((query: string) => ({
      matches: query === PHONE_QUERY ? phone : false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    Element.prototype.scrollBy = vi.fn() as never;
    fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
    vi.resetModules();
  });

  const slide = (slideId: string, n: number): SliderSlide => ({
    id: slideId,
    style: 'beside',
    textSide: 'start',
    background: 'soft',
    headline: `Headline ${n}`,
    buttonLabel: `Go ${n}`,
    href: `/offers/${n}`,
    sponsored: false,
  });
  const view: SliderView = {
    id: SLIDER,
    view: 'hero',
    height: 'medium',
    indicator: 'dots',
    autoplay: 'off',
    seconds: 5,
    cardsPerView: 4,
    cardShape: 'square',
    slides: [slide(S1, 1), slide(S2, 2)],
  };
  const draw = async (track: boolean) => {
    const { HeroSlider } = await import('../src/slider/hero-slider.tsx');
    return render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <HeroSlider slider={view} track={track} />
      </NextIntlClientProvider>,
    );
  };
  const seen = (element: Element, ratio = 0.6) =>
    ({ target: element, isIntersecting: ratio > 0, intersectionRatio: ratio }) as never;
  const bodies = () =>
    fetchMock.mock.calls.map(
      (call) => JSON.parse((call as unknown as [string, RequestInit])[1].body as string) as unknown,
    );

  it('reports each slide seen once, when half of it is on screen, and a click on its link', async () => {
    const page = await draw(true);
    expect(observed.map((element) => element.getAttribute('data-slide-id'))).toEqual([S1, S2]);
    act(() => {
      observers[0]!([seen(observed[0]!), seen(observed[1]!, 0.3)], {} as IntersectionObserver);
      observers[0]!([seen(observed[0]!)], {} as IntersectionObserver);
    });
    act(() => void vi.advanceTimersByTime(SLIDER_FLUSH_DELAY_MS));
    fireEvent.click(page.getByText('Headline 2'));
    // A right click (the context menu) does not count; a middle click (a new tab) does.
    fireEvent(
      page.getByText('Headline 1'),
      new MouseEvent('auxclick', { bubbles: true, button: 2 }),
    );
    phone = false;
    fireEvent(
      page.getByText('Headline 1'),
      new MouseEvent('auxclick', { bubbles: true, button: 1 }),
    );
    expect(bodies()).toEqual([
      { device: 'phone', events: [{ sliderId: SLIDER, slideId: S1, type: 'impression' }] },
      { device: 'phone', events: [{ sliderId: SLIDER, slideId: S2, type: 'click' }] },
      { device: 'desktop', events: [{ sliderId: SLIDER, slideId: S1, type: 'click' }] },
    ]);
  });

  it('counts the cards of a Cards slider the same way', async () => {
    const { CardsSlider } = await import('../src/slider/cards-slider.tsx');
    const page = render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <CardsSlider slider={{ ...view, view: 'cards' }} track />
      </NextIntlClientProvider>,
    );
    expect(observed.map((element) => element.getAttribute('data-slide-id'))).toEqual([S1, S2]);
    act(() => observers[0]!([seen(observed[1]!)], {} as IntersectionObserver));
    fireEvent.click(page.getByText('Headline 1'));
    act(() => void vi.advanceTimersByTime(SLIDER_FLUSH_DELAY_MS));
    expect(bodies()).toEqual([
      {
        device: 'phone',
        events: [
          { sliderId: SLIDER, slideId: S2, type: 'impression' },
          { sliderId: SLIDER, slideId: S1, type: 'click' },
        ],
      },
    ]);
  });

  it('counts nothing in a preview', async () => {
    const page = await draw(false);
    expect(observed).toEqual([]);
    fireEvent.click(page.getByText('Headline 1'));
    act(() => void vi.advanceTimersByTime(SLIDER_FLUSH_DELAY_MS));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
