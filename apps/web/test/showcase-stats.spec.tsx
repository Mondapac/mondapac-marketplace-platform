// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseStorefrontApiConfig, type StorefrontApiConfig } from '../src/storefront/config.ts';
import { isSessionPathAllowed, relaySession } from '../src/storefront/session-relay.ts';
import {
  createShowcaseReporter,
  FLUSH_DELAY_MS,
  privacyControlOn,
  SHOWCASE_EVENTS_PATH,
  showcaseBatches,
} from '../src/storefront/showcase-stats.ts';

// The showcase counts of the buyer site (showcases phase 5): the events are batched within the
// API's limits and sent through the relay with no cookie; Global Privacy Control sends nothing; a
// showcase is reported shown when half of it is on screen, and clicked through any link in it.

const id = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const A = id(0xd1);
const B = id(0xd2);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('showcase event batches', () => {
  it('drops repeats and malformed ids, and keeps 16 events and 8 showcases per request', () => {
    expect(
      showcaseBatches([
        { showcaseId: A, type: 'impression' },
        { showcaseId: A.toUpperCase(), type: 'impression' },
        { showcaseId: 'x', type: 'click' },
        { showcaseId: A, type: 'click' },
      ]),
    ).toEqual([
      [
        { showcaseId: A, type: 'impression' },
        { showcaseId: A, type: 'click' },
      ],
    ]);
    const nine = Array.from({ length: 9 }, (_, n) => ({
      showcaseId: id(0xe0 + n),
      type: 'impression' as const,
    }));
    expect(showcaseBatches(nine).map((batch) => batch.length)).toEqual([8, 1]);
    const both = nine.slice(0, 8).flatMap((event) => [event, { ...event, type: 'click' as const }]);
    expect(showcaseBatches([...both, nine[8]!]).map((batch) => batch.length)).toEqual([16, 1]);
  });
});

describe('showcase event kinds', () => {
  it('keeps a fallback impression apart from a plain one, and drops a fallback flag from other events', () => {
    expect(
      showcaseBatches([
        { showcaseId: A, type: 'impression' },
        { showcaseId: A, type: 'impression', fallback: true },
        { showcaseId: A, type: 'impression', fallback: true },
        { showcaseId: A, type: 'click', fallback: true },
        { showcaseId: A, type: 'cart-add' },
      ]),
    ).toEqual([
      [
        { showcaseId: A, type: 'impression' },
        { showcaseId: A, type: 'impression', fallback: true },
        { showcaseId: A, type: 'click' },
        { showcaseId: A, type: 'cart-add' },
      ],
    ]);
  });
});

describe('the showcase reporter', () => {
  const setup = (privacyControl = false) => {
    const sent: { path: string; init: RequestInit }[] = [];
    let pending: (() => void) | null = null;
    const reporter = createShowcaseReporter(
      (path, init) => {
        sent.push({ path, init });
        return Promise.resolve();
      },
      { privacyControl, schedule: (run) => (pending = run) },
    );
    return { sent, reporter, tick: () => pending?.() };
  };

  it('waits for the page’s other shown showcases, then sends one request with no cookie', () => {
    const { sent, reporter, tick } = setup();
    reporter.report({ showcaseId: A, type: 'impression' });
    reporter.report({ showcaseId: B, type: 'impression' });
    expect(sent).toEqual([]);
    tick();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.path).toBe(SHOWCASE_EVENTS_PATH);
    expect(sent[0]!.init).toMatchObject({ method: 'POST', credentials: 'omit', keepalive: true });
    expect(JSON.parse(sent[0]!.init.body as string)).toEqual({
      events: [
        { showcaseId: A, type: 'impression' },
        { showcaseId: B, type: 'impression' },
      ],
    });
  });

  it('sends a click at once, with what was waiting', () => {
    const { sent, reporter } = setup();
    reporter.report({ showcaseId: A, type: 'impression' });
    reporter.report({ showcaseId: A, type: 'click' });
    const sentBody = JSON.parse(sent[0]!.init.body as string) as { events: unknown[] };
    expect(sentBody.events).toHaveLength(2);
  });

  it('sends nothing with Global Privacy Control', () => {
    const { sent, reporter, tick } = setup(true);
    reporter.report({ showcaseId: A, type: 'impression' });
    reporter.report({ showcaseId: A, type: 'click' });
    tick();
    expect(sent).toEqual([]);
    expect(privacyControlOn({ globalPrivacyControl: true })).toBe(true);
    expect(privacyControlOn({})).toBe(false);
  });
});

describe('the relay of the showcase counts', () => {
  const SECRET = Buffer.alloc(32, 7).toString('base64');
  const CONFIG = parseStorefrontApiConfig({
    API_BASE_URL: 'http://localhost:3000',
    STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU',
    BFF_CLIENT_ADDRESS_KEY_ID: 'storefront',
    BFF_CLIENT_ADDRESS_SECRET: SECRET,
  }) as StorefrontApiConfig;

  it('allows only POST engagement/showcases', () => {
    expect(isSessionPathAllowed('POST', ['engagement', 'showcases'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['engagement', 'showcases'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['engagement', 'blocks'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['engagement', 'admin', 'showcase-stats'])).toBe(false);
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
    const body = JSON.stringify({ events: [{ showcaseId: A, type: 'impression' }] });
    const request = new Request('http://storefront.localhost:3003/api/engagement/showcases', {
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
      ['engagement', 'showcases'],
      fetchImpl,
      () => undefined,
    );
    expect(response.status).toBe(204);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://localhost:3000/engagement/showcases');
    expect(calls[0]!.headers.get('cookie')).toBeNull();
    expect(calls[0]!.headers.get('sec-gpc')).toBe('1');
    expect(calls[0]!.body).toBe(body);
  });
});

describe('the showcase tracker', () => {
  it('reports a showcase shown once when half of it is on screen, and a link click', async () => {
    const observers: { callback: IntersectionObserverCallback; disconnect: () => void }[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          observers.push({ callback, disconnect: () => undefined });
        }
        observe() {}
        disconnect() {}
      },
    );
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
    const { ShowcaseTracker } = await import('../src/home/showcase-tracker.tsx');
    const view = render(
      <ShowcaseTracker showcaseId={A}>
        <section>
          <a href="/p/x">Dates</a>
        </section>
      </ShowcaseTracker>,
    );
    const seen = { isIntersecting: true, intersectionRatio: 0.6 } as IntersectionObserverEntry;
    act(() => {
      observers[0]!.callback([seen], {} as IntersectionObserver);
    });
    act(() => {
      vi.advanceTimersByTime(FLUSH_DELAY_MS);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(view.getByText('Dates'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // A middle click (a new tab) counts too; a right click (the context menu) does not.
    fireEvent(view.getByText('Dates'), new MouseEvent('auxclick', { bubbles: true, button: 2 }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fireEvent(view.getByText('Dates'), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const bodies = fetchMock.mock.calls.map(
      (call) => JSON.parse((call as unknown as [string, RequestInit])[1].body as string) as unknown,
    );
    expect(bodies).toEqual([
      { events: [{ showcaseId: A, type: 'impression' }] },
      { events: [{ showcaseId: A, type: 'click' }] },
      { events: [{ showcaseId: A, type: 'click' }] },
    ]);
    vi.useRealTimers();
  });

  it('reports a cart add once per page view, and says when the row came from its fallback', async () => {
    const observers: { callback: IntersectionObserverCallback }[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          observers.push({ callback });
        }
        observe() {}
        disconnect() {}
      },
    );
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
    const { ShowcaseTracker } = await import('../src/home/showcase-tracker.tsx');
    const view = render(
      <ShowcaseTracker showcaseId={A} fromFallback>
        <section>
          <button type="button" data-cart-add="">
            Add
          </button>
          <button type="button" data-cart-add="" aria-disabled="true">
            Add offline
          </button>
          <button type="button">Other</button>
        </section>
      </ShowcaseTracker>,
    );
    act(() => {
      observers[0]!.callback(
        [{ isIntersecting: true, intersectionRatio: 0.6 } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
    act(() => {
      vi.advanceTimersByTime(FLUSH_DELAY_MS);
    });
    fireEvent.click(view.getByText('Other'));
    fireEvent.click(view.getByText('Add offline'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(view.getByText('Add'));
    fireEvent.click(view.getByText('Add'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const bodies = fetchMock.mock.calls.map(
      (call) => JSON.parse((call as unknown as [string, RequestInit])[1].body as string) as unknown,
    );
    expect(bodies).toEqual([
      { events: [{ showcaseId: A, type: 'impression', fallback: true }] },
      { events: [{ showcaseId: A, type: 'cart-add' }] },
    ]);
    vi.useRealTimers();
  });
});
