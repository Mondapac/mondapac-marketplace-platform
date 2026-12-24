// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { PromoPopup } from '../src/popup/promo-popup.tsx';
import { LAYER_RULES, type OpenLayers } from '../src/shell/open-layers.ts';
import { parseStorefrontApiConfig, type StorefrontApiConfig } from '../src/storefront/config.ts';
import { POPUP_EVENT_PATH } from '../src/storefront/popup-stats.ts';
import { isSessionPathAllowed, relaySession } from '../src/storefront/session-relay.ts';

// The popup counts of the buyer site (popup upgrade PR 2.1): one event when a popup is shown, and
// at most one more when the buyer uses its button or closes it; a popup that leaves by itself (a
// panel opens, the page changes) sends no second one; Global Privacy Control sends nothing; the
// relay passes the event on with no cookie.

const nav = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));
const store = vi.hoisted(() => ({
  state: { layers: {} as OpenLayers, setDialogOpen: vi.fn() },
}));
vi.mock('../src/shell/store-context.tsx', () => ({ useStore: () => store.state }));

const only = (open: keyof OpenLayers | null) =>
  Object.fromEntries(
    Object.keys(LAYER_RULES).map((layer) => [layer, layer === open]),
  ) as unknown as OpenLayers;

const ID = '01990000-0000-7000-8000-0000000000d1';
const popup = {
  id: ID,
  versionNo: 3,
  format: 'modal',
  headline: 'Your first order, on us',
  ctaLabel: 'Shop now',
  href: '/offers',
  trigger: 'delay',
  delaySeconds: 0,
  restDays: 7,
  maxViews: 3,
};

let fetchMock: ReturnType<typeof vi.fn>;
/** Every event sent, as [type, device]. */
const sent = () =>
  (fetchMock.mock.calls as unknown as [string, RequestInit][])
    .filter(([path]) => path === POPUP_EVENT_PATH)
    .map(([, init]) => JSON.parse(init.body as string) as Record<string, unknown>);
const types = () => sent().map((event) => event.type);

async function settle() {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  }
}
const page = () => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <PromoPopup consentPending={false} />
  </NextIntlClientProvider>
);
async function shown() {
  const result = render(page());
  await settle();
  expect(screen.queryByRole('dialog')).not.toBeNull();
  return result;
}

beforeEach(() => {
  nav.pathname = '/';
  window.localStorage.clear();
  window.sessionStorage.clear();
  store.state.layers = only(null);
  window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
  fetchMock = vi.fn((path: string) =>
    Promise.resolve(
      path === POPUP_EVENT_PATH
        ? new Response(null, { status: 204 })
        : new Response(JSON.stringify({ popups: [popup] }), { status: 200 }),
    ),
  );
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (window.navigator as { globalPrivacyControl?: unknown }).globalPrivacyControl;
});

describe('the popup reports what happened to it', () => {
  it('reports the version shown with the screen class, and no cookie', async () => {
    await shown();
    expect(sent()).toEqual([{ popupId: ID, versionNo: 3, device: 'desktop', type: 'shown' }]);
    const init = (fetchMock.mock.calls as unknown as [string, RequestInit][]).find(
      ([path]) => path === POPUP_EVENT_PATH,
    )![1];
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', keepalive: true });
  });

  it('reports a phone by the width the popup is drawn at', async () => {
    window.matchMedia = vi.fn(() => ({ matches: true })) as unknown as typeof window.matchMedia;
    await shown();
    expect(sent()).toMatchObject([{ device: 'phone', type: 'shown' }]);
  });

  it.each([
    [
      'the close button',
      () => fireEvent.click(screen.getByRole('button', { name: 'Close offer' })),
    ],
    ['"No, thanks"', () => fireEvent.click(screen.getByRole('button', { name: 'No, thanks' }))],
    ['Esc', () => fireEvent.keyDown(document, { key: 'Escape' })],
    ['the backdrop', () => fireEvent.click(document.querySelector('.pu-scrim')!)],
  ])('reports closed once for %s', async (_name, close) => {
    await shown();
    close();
    await settle();
    expect(types()).toEqual(['shown', 'closed']);
  });

  it('reports the button as used, not also as closed', async () => {
    await shown();
    fireEvent.click(screen.getByRole('link', { name: 'Shop now' }));
    await settle();
    expect(types()).toEqual(['shown', 'used']);
  });

  it('counts a middle click as used and keeps the popup, and closing it then adds nothing', async () => {
    await shown();
    const link = screen.getByRole('link', { name: 'Shop now' });
    // A right click opens the browser's menu: not a use.
    fireEvent(link, new MouseEvent('auxclick', { bubbles: true, button: 2 }));
    expect(types()).toEqual(['shown']);
    fireEvent(link, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(screen.queryByRole('dialog')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close offer' }));
    expect(types()).toEqual(['shown', 'used']);
  });

  it('reports no close when a panel takes its place or the buyer goes to another page', async () => {
    const result = await shown();
    store.state.layers = only('megaDrawer');
    result.rerender(page());
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(types()).toEqual(['shown']);

    cleanup();
    window.sessionStorage.clear();
    window.localStorage.clear();
    store.state.layers = only(null);
    fetchMock.mockClear();
    const again = await shown();
    nav.pathname = '/checkout';
    again.rerender(page());
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(types()).toEqual(['shown']);
  });

  it('sends nothing with Global Privacy Control', async () => {
    Object.defineProperty(window.navigator, 'globalPrivacyControl', {
      value: true,
      configurable: true,
    });
    await shown();
    fireEvent.click(screen.getByRole('button', { name: 'Close offer' }));
    expect(sent()).toEqual([]);
  });

  it('works the same when the event cannot be sent', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((path: string) =>
        path === POPUP_EVENT_PATH
          ? Promise.reject(new Error('down'))
          : Promise.resolve(new Response(JSON.stringify({ popups: [popup] }), { status: 200 })),
      ),
    );
    await shown();
    fireEvent.click(screen.getByRole('button', { name: 'Close offer' }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the relay of the popup counts', () => {
  const CONFIG = parseStorefrontApiConfig({
    API_BASE_URL: 'http://localhost:3000',
    STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU',
    BFF_CLIENT_ADDRESS_KEY_ID: 'storefront',
    BFF_CLIENT_ADDRESS_SECRET: Buffer.alloc(32, 7).toString('base64'),
  }) as StorefrontApiConfig;

  it('allows only POST engagement/popups', () => {
    expect(isSessionPathAllowed('POST', ['engagement', 'popups'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['engagement', 'popups'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['engagement', 'popups', 'x'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['engagement', 'admin', 'popup-stats'])).toBe(false);
  });

  const send = (headers: Record<string, string> = {}) => {
    const calls: { url: string; headers: Headers; body: unknown }[] = [];
    const fetchImpl = ((url: string, init: RequestInit) => {
      calls.push({ url, headers: new Headers(init.headers), body: init.body });
      return Promise.resolve(
        new Response(null, {
          status: 204,
          headers: { 'set-cookie': '__Host-session-customer-AU=zzz; Path=/; Secure; HttpOnly' },
        }),
      );
    }) as unknown as typeof fetch;
    const body = JSON.stringify({ popupId: ID, versionNo: 3, device: 'phone', type: 'shown' });
    const request = new Request(`http://storefront.localhost:3003${POPUP_EVENT_PATH}`, {
      method: 'POST',
      headers: {
        host: 'storefront.localhost:3003',
        'x-mp-client-address': '203.0.113.9',
        origin: 'http://storefront.localhost:3003',
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
        'sec-gpc': '1',
        cookie: '__Host-session-customer-AU=abc; __Host-cart-guest-AU=def',
        ...headers,
      },
      body,
      duplex: 'half',
    } as RequestInit);
    return {
      body,
      calls,
      response: relaySession(CONFIG, request, ['engagement', 'popups'], fetchImpl, () => undefined),
    };
  };

  it('passes the body and Sec-GPC on, and no cookie either way', async () => {
    const { body, calls, response } = send();
    const answer = await response;
    expect(answer.status).toBe(204);
    expect(answer.headers.get('set-cookie')).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://localhost:3000/engagement/popups');
    expect(calls[0]!.headers.get('cookie')).toBeNull();
    expect(calls[0]!.headers.get('sec-gpc')).toBe('1');
    expect(calls[0]!.body).toBe(body);
  });

  it('refuses another site’s page', async () => {
    const { calls, response } = send({
      origin: 'https://evil.example',
      'sec-fetch-site': 'cross-site',
    });
    expect((await response).status).toBe(403);
    expect(calls).toEqual([]);
  });
});
