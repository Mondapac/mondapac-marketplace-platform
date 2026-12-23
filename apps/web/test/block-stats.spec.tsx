// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BLOCK_EVENTS_PATH,
  BLOCK_FLUSH_DELAY_MS,
  blockBatches,
  createBlockReporter,
} from '../src/storefront/block-stats.ts';
import { homeFrom, publishedPageId } from '../src/storefront/home-source.ts';
import { parseStorefrontApiConfig, type StorefrontApiConfig } from '../src/storefront/config.ts';
import { isSessionPathAllowed, relaySession } from '../src/storefront/session-relay.ts';

// The module counts of the buyer site (page editor phase 5): the events are batched within the
// API's limits and sent through the relay with no cookie; Global Privacy Control sends nothing; a
// module is reported shown when half of it is on screen and clicked through any link in it; only a
// public page read names the page and module, so a preview counts nothing.

const id = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const PAGE = id(0x10);
const OTHER_PAGE = id(0x11);
const M1 = id(0xa1);
const M2 = id(0xa2);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('block event batches', () => {
  it('drops repeats and malformed ids, and keeps 20 events and 2 pages per request', () => {
    expect(
      blockBatches([
        { pageId: PAGE, placementId: M1, type: 'impression' },
        { pageId: PAGE.toUpperCase(), placementId: M1, type: 'impression' },
        { pageId: PAGE, placementId: 'moved-x', type: 'click' },
        { pageId: PAGE, placementId: M1, type: 'click' },
      ]),
    ).toEqual([
      [
        { pageId: PAGE, placementId: M1, type: 'impression' },
        { pageId: PAGE, placementId: M1, type: 'click' },
      ],
    ]);
    const many = Array.from({ length: 21 }, (_, n) => ({
      pageId: PAGE,
      placementId: id(0x100 + n),
      type: 'impression' as const,
    }));
    expect(blockBatches(many).map((batch) => batch.length)).toEqual([20, 1]);
    const three = [PAGE, OTHER_PAGE, id(0x12)].map((pageId) => ({
      pageId,
      placementId: M1,
      type: 'impression' as const,
    }));
    expect(blockBatches(three).map((batch) => batch.length)).toEqual([2, 1]);
  });
});

describe('the block reporter', () => {
  const setup = (privacyControl = false) => {
    const sent: { path: string; init: RequestInit }[] = [];
    let pending: (() => void) | null = null;
    const reporter = createBlockReporter(
      (path, init) => {
        sent.push({ path, init });
        return Promise.resolve();
      },
      { privacyControl, schedule: (run) => (pending = run) },
    );
    return { sent, reporter, tick: () => pending?.() };
  };

  it('waits for the page’s other shown modules, then sends one request with no cookie', () => {
    const { sent, reporter, tick } = setup();
    reporter.report({ pageId: PAGE, placementId: M1, type: 'impression' });
    reporter.report({ pageId: PAGE, placementId: M2, type: 'impression' });
    expect(sent).toEqual([]);
    tick();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.path).toBe(BLOCK_EVENTS_PATH);
    expect(sent[0]!.init).toMatchObject({ method: 'POST', credentials: 'omit', keepalive: true });
    expect(JSON.parse(sent[0]!.init.body as string)).toEqual({
      events: [
        { pageId: PAGE, placementId: M1, type: 'impression' },
        { pageId: PAGE, placementId: M2, type: 'impression' },
      ],
    });
  });

  it('sends a click at once, with what was waiting', () => {
    const { sent, reporter } = setup();
    reporter.report({ pageId: PAGE, placementId: M1, type: 'impression' });
    reporter.report({ pageId: PAGE, placementId: M1, type: 'click' });
    expect((JSON.parse(sent[0]!.init.body as string) as { events: unknown[] }).events).toHaveLength(
      2,
    );
  });

  it('sends nothing with Global Privacy Control', () => {
    const { sent, reporter, tick } = setup(true);
    reporter.report({ pageId: PAGE, placementId: M1, type: 'impression' });
    reporter.report({ pageId: PAGE, placementId: M1, type: 'click' });
    tick();
    expect(sent).toEqual([]);
  });
});

describe('the relay of the block counts', () => {
  const SECRET = Buffer.alloc(32, 7).toString('base64');
  const CONFIG = parseStorefrontApiConfig({
    API_BASE_URL: 'http://localhost:3000',
    STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU',
    BFF_CLIENT_ADDRESS_KEY_ID: 'storefront',
    BFF_CLIENT_ADDRESS_SECRET: SECRET,
  }) as StorefrontApiConfig;

  it('allows only POST engagement/blocks, and the admin read never crosses', () => {
    expect(isSessionPathAllowed('POST', ['engagement', 'blocks'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['engagement', 'blocks'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['engagement', 'admin', 'block-stats'])).toBe(false);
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
      events: [{ pageId: PAGE, placementId: M1, type: 'impression' }],
    });
    const request = new Request('http://storefront.localhost:3003/api/engagement/blocks', {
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
      ['engagement', 'blocks'],
      fetchImpl,
      () => undefined,
    );
    expect(response.status).toBe(204);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(calls[0]!.url).toBe('http://localhost:3000/engagement/blocks');
    expect(calls[0]!.headers.get('cookie')).toBeNull();
    expect(calls[0]!.headers.get('sec-gpc')).toBe('1');
    expect(calls[0]!.body).toBe(body);
  });
});

describe('which sections name their module', () => {
  const page = (withId: boolean) =>
    ({
      kind: 'ok' as const,
      body: {
        kind: 'page',
        page: {
          ...(withId ? { id: PAGE.toUpperCase() } : {}),
          key: 'home',
          slots: [
            {
              key: 'main',
              kind: 'modules',
              modules: [
                { id: M1, module: 'info-strip', config: { items: [{ icon: 'delivery' }] } },
                { id: M2, module: 'info-strip', config: { items: [{ icon: 'tax' }] } },
              ],
            },
          ],
        },
      },
    }) as const;
  const reads = (withId: boolean) => ({
    page: page(withId),
    tree: { kind: 'ok' as const, body: [] },
    shelves: new Map(),
  });

  it('reads the page id from the public page answer only', () => {
    expect(publishedPageId(page(true).body)).toBe(PAGE);
    expect(publishedPageId(page(false).body)).toBeNull();
    expect(publishedPageId({ kind: 'page', page: { id: 'nope' } })).toBeNull();
  });

  it('marks each section of a public page with its page and module', () => {
    const home = homeFrom(reads(true), null, null, undefined, { trackBlocks: true });
    expect(home.sections.map((section) => section.block)).toEqual([
      { pageId: PAGE, placementId: M1 },
      { pageId: PAGE, placementId: M2 },
    ]);
  });

  it('marks nothing unless the caller asks (a preview), or when the page names no id', () => {
    expect(homeFrom(reads(true)).sections.every((section) => section.block === undefined)).toBe(
      true,
    );
    expect(
      homeFrom(reads(false), null, null, undefined, { trackBlocks: true }).sections.every(
        (section) => section.block === undefined,
      ),
    ).toBe(true);
  });
});

describe('the block tracker', () => {
  it('reports a module shown once when half of it is on screen, and a link click', async () => {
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
    const { BlockTracker } = await import('../src/home/block-tracker.tsx');
    const view = render(
      <BlockTracker pageId={PAGE} placementId={M1}>
        <section>
          <a href="/offers">Offers</a>
          <p>Plain text</p>
        </section>
      </BlockTracker>,
    );
    // The wrapper takes no box of its own.
    expect((view.container.firstElementChild as HTMLElement).style.display).toBe('contents');
    act(() => {
      observers[0]!.callback(
        [{ isIntersecting: true, intersectionRatio: 0.6 } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
    act(() => {
      vi.advanceTimersByTime(BLOCK_FLUSH_DELAY_MS);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(view.getByText('Plain text'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(view.getByText('Offers'));
    fireEvent(view.getByText('Offers'), new MouseEvent('auxclick', { bubbles: true, button: 2 }));
    fireEvent(view.getByText('Offers'), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const bodies = fetchMock.mock.calls.map(
      (call) => JSON.parse((call as unknown as [string, RequestInit])[1].body as string) as unknown,
    );
    expect(bodies).toEqual([
      { events: [{ pageId: PAGE, placementId: M1, type: 'impression' }] },
      { events: [{ pageId: PAGE, placementId: M1, type: 'click' }] },
      { events: [{ pageId: PAGE, placementId: M1, type: 'click' }] },
    ]);
    vi.useRealTimers();
  });
});
