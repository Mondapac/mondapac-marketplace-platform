import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { storefrontCsp } from '../src/security/storefront-csp.ts';

const request = vi.hoisted(() => ({
  host: 'storefront.localhost:3003',
  csp: null as string | null,
  consent: undefined as string | undefined,
  ga4: undefined as undefined | { id: string; nonce: string | null; enabled: boolean },
  shell: undefined as
    undefined | { analyticsAvailable?: boolean; googleAvailable?: boolean; oneTap?: unknown },
  /** The proxy's mark for Google One Tap, and whether the switch is on for this visitor. */
  mark: null as string | null,
  oneTap: false,
}));

vi.mock('next-intl', () => ({
  NextIntlClientProvider: ({ children }: { children: unknown }) => children,
}));
vi.mock('next-intl/server', () => ({
  getLocale: () => Promise.resolve('en'),
  getMessages: () => Promise.resolve(messages),
  getTranslations: () => Promise.resolve((key: string) => key),
}));
vi.mock('next/headers', () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) =>
        name === 'sf-consent' && request.consent !== undefined
          ? { value: request.consent }
          : undefined,
    }),
  headers: () =>
    Promise.resolve(
      new Headers({
        host: request.host,
        ...(request.csp === null ? {} : { 'content-security-policy': request.csp }),
        ...(request.mark === null ? {} : { 'x-mp-one-tap': request.mark }),
      }),
    ),
}));
vi.mock('../src/errors/safe-refresh.tsx', () => ({
  SafeRefresh: ({ children }: { children: ReactNode }) => <div data-safe-refresh>{children}</div>,
}));
vi.mock('../src/shell/store-shell.tsx', () => ({
  StoreShell: (props: { children: unknown; analyticsAvailable?: boolean }) => {
    request.shell = props;
    return props.children;
  },
}));
vi.mock('../src/one-tap/one-tap-source.ts', () => ({
  loadOneTapAvailable: () => Promise.resolve(request.oneTap),
}));
vi.mock('../src/analytics/ga4.tsx', () => ({
  Ga4: (props: { id: string; nonce: string | null; enabled: boolean }) => {
    request.ga4 = props;
    return null;
  },
}));
vi.mock('../src/storefront/source.ts', () => ({
  loadStorefrontContent: () => Promise.resolve({}),
  loadCartSource: () => Promise.resolve({}),
  loadLiveCart: () => Promise.resolve(null),
  loadDepartments: () => Promise.resolve({}),
  loadTileBackground: () => Promise.resolve(null),
  loadCheckout: () => Promise.resolve({ customer: null }),
  loadAssistant: () => Promise.resolve({}),
  loadDeliveryLocator: () => Promise.resolve({}),
  storefrontIsLive: () => false,
}));
vi.mock('../src/storefront/photo-source.ts', () => ({
  photoBase: () => Promise.resolve(null),
}));

// Both root layouts draw this document; only the shop's allows analytics.
const { SiteDocument } = await import('../src/shell/site-document.tsx');
const render = async (analyticsAllowed = true) =>
  renderToStaticMarkup(await SiteDocument({ children: 'page', analyticsAllowed }));

beforeEach(() => {
  request.host = 'storefront.localhost:3003';
  request.csp = storefrontCsp('nonce123==', false, null, true);
  request.consent = undefined;
  request.ga4 = undefined;
  request.shell = undefined;
  request.mark = null;
  request.oneTap = false;
  vi.stubEnv('STOREFRONT_HOSTS', 'http://storefront.localhost:3003=AU');
  vi.stubEnv('STOREFRONT_GA4_IDS', 'AU=G-ABC123XYZ9');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it('keeps typed text through a refresh in an old tab, on every page of the site', async () => {
  expect(await render()).toContain('<div data-safe-refresh="true">page</div>');
});

describe('root layout analytics', () => {
  it('renders no tag and offers no analytics without an ID', async () => {
    vi.stubEnv('STOREFRONT_GA4_IDS', '');
    await render();
    expect(request.ga4).toBeUndefined();
    expect(request.shell?.analyticsAvailable).toBe(false);
  });

  it('renders no tag for an invalid ID', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubEnv('STOREFRONT_GA4_IDS', 'AU=UA-1234');
    await render();
    expect(request.ga4).toBeUndefined();
  });

  it.each([
    ['no choice yet', undefined],
    ['a v1 cookie', 'v1.p1'],
    ['Reject', 'v2.p0.a0'],
    ['Personalization alone', 'v2.p1.a0'],
  ])('has the tag off after %s', async (_name, consent) => {
    request.consent = consent;
    await render();
    expect(request.ga4).toMatchObject({ id: 'G-ABC123XYZ9', enabled: false });
    expect(request.shell?.analyticsAvailable).toBe(true);
  });

  it('has the tag on after Accept, with the nonce of the request', async () => {
    request.consent = 'v2.p1.a1';
    await render();
    expect(request.ga4).toEqual({ id: 'G-ABC123XYZ9', nonce: 'nonce123==', enabled: true });
  });
});

describe('checkout analytics', () => {
  it('renders no tag in a document that does not allow it, even after Accept', async () => {
    request.consent = 'v2.p1.a1';
    await render(false);
    expect(request.ga4).toBeUndefined();
    // Left out: not allowed, so a layout that forgets to say so loads nothing.
    renderToStaticMarkup(await SiteDocument({ children: 'page' }));
    expect(request.ga4).toBeUndefined();
    // The cookie choice is the whole site's, so checkout still offers it.
    expect(request.shell?.analyticsAvailable).toBe(true);
  });
});

describe('root layout and Google One Tap (guest sign-up PR 4.1c)', () => {
  const draw = async (oneTapAllowed?: boolean) => {
    renderToStaticMarkup(
      await SiteDocument({
        children: 'page',
        ...(oneTapAllowed === undefined ? {} : { oneTapAllowed }),
      }),
    );
    return request.shell;
  };

  it('hands on the mark with the nonce, only where the layout allows it', async () => {
    request.mark = 'client-1.apps.googleusercontent.com';
    expect((await draw(true))?.oneTap).toEqual({ clientId: request.mark, nonce: 'nonce123==' });
    expect((await draw())?.oneTap).toBeNull();
    request.mark = null;
    expect((await draw(true))?.oneTap).toBeNull();
  });

  it('lets the cookie choice ask about it while it is on', async () => {
    expect((await draw(true))?.googleAvailable).toBe(false);
    request.oneTap = true;
    expect((await draw(true))?.googleAvailable).toBe(true);
  });
});
