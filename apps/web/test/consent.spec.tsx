// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { ConsentBar } from '../src/consent/consent-bar.tsx';
import { forgetPendingLink, takePendingLink } from '../src/campaign-link/campaign-link.ts';
import { CONSENT_VERSION, consentOf, consentValue, mustAsk } from '../src/consent/consent.ts';
import { CookieSettings } from '../src/consent/cookie-settings.tsx';
import { saveConsent } from '../src/consent/save-consent.ts';
import { productViewRequest } from '../src/storefront/engagement.ts';

const nav = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

const jar = vi.hoisted(() => ({
  set: vi.fn(),
  getAll: vi.fn(() => [] as { name: string }[]),
}));
const incoming = vi.hoisted(() => ({
  host: 'storefront.localhost:3003',
  gpc: false,
}));
/** Whether the Market counts campaign links. */
const links = vi.hoisted(() => ({ counting: false }));
/** Whether One Tap is on for this visitor. */
const oneTap = vi.hoisted(() => ({ on: false }));
vi.mock('../src/one-tap/one-tap-source.ts', () => ({
  loadOneTapAvailable: () => Promise.resolve(oneTap.on),
}));
vi.mock('../src/campaign-link/link-counting.ts', () => ({
  loadLinkCounting: () => Promise.resolve(links.counting),
}));
vi.mock('next/headers', () => ({
  cookies: () => Promise.resolve(jar),
  headers: () =>
    Promise.resolve(
      new Headers({ host: incoming.host, ...(incoming.gpc ? { 'sec-gpc': '1' } : {}) }),
    ),
}));

beforeEach(() => {
  nav.pathname = '/';
  incoming.host = 'storefront.localhost:3003';
  incoming.gpc = false;
  links.counting = false;
  oneTap.on = false;
  vi.stubEnv('STOREFRONT_HOSTS', 'http://storefront.localhost:3003=AU');
  vi.stubEnv('STOREFRONT_GA4_IDS', '');
  jar.set.mockReset();
  jar.getAll.mockReset().mockReturnValue([]);
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const withIntl = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );

describe('consent cookie value', () => {
  it('reads back what it writes', () => {
    for (const personalization of [true, false])
      for (const analytics of [true, false]) {
        const consent = { personalization, analytics };
        expect(consentOf(consentValue(consent))).toEqual(consent);
      }
    expect(consentValue({ personalization: true, analytics: false })).toBe('v2.p1.a0');
  });

  it('asks again when the value is missing, malformed, from version 1 or from a later one', () => {
    expect(consentOf(undefined)).toBeNull();
    expect(consentOf('yes')).toBeNull();
    expect(consentOf('v1.p1')).toBeNull();
    expect(consentOf('v2.p1')).toBeNull();
    expect(consentOf(`v${CONSENT_VERSION + 1}.p1.a1`)).toBeNull();
  });
});

describe('product view request', () => {
  const PRODUCT = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
  const on = { personalization: true, analytics: false };
  const open = { csrfToken: null, privacyControl: false };

  it('sends nothing without Personalization, with Global Privacy Control, or for a bad id', () => {
    expect(productViewRequest(PRODUCT, null, open)).toBeNull();
    expect(
      productViewRequest(PRODUCT, { personalization: false, analytics: true }, open),
    ).toBeNull();
    expect(productViewRequest(PRODUCT, on, { csrfToken: null, privacyControl: true })).toBeNull();
    expect(productViewRequest('../cart', on, open)).toBeNull();
  });

  it('sends the product id only, and never claims consent itself (the relay adds it)', () => {
    const init = productViewRequest(PRODUCT.toUpperCase(), on, {
      csrfToken: 't0k',
      privacyControl: false,
    });
    expect(JSON.parse(init?.body as string)).toEqual({
      kind: 'product-viewed',
      productId: PRODUCT,
    });
    expect(init?.headers).toEqual({ 'content-type': 'application/json', 'x-csrf-token': 't0k' });
    expect(init?.credentials).toBe('same-origin');
  });
});

describe('saveConsent', () => {
  it('keeps the choice in a one-year Secure Lax cookie', async () => {
    await saveConsent(true, false);
    expect(jar.set).toHaveBeenCalledTimes(1);
    expect(jar.set).toHaveBeenCalledWith('sf-consent', 'v2.p1.a0', {
      path: '/',
      maxAge: 31536000,
      sameSite: 'lax',
      secure: true,
      httpOnly: true,
    });
  });

  it('deletes the behaviour cookie when Personalization is off', async () => {
    jar.getAll.mockReturnValue([
      { name: '__Host-engagement-guest-AU' },
      { name: '__Host-cart-guest-AU' },
      { name: 'sf-palette' },
    ]);
    await saveConsent(false, false);
    expect(jar.set).toHaveBeenCalledWith('sf-consent', 'v2.p0.a0', expect.anything());
    expect(jar.set).toHaveBeenCalledWith(
      '__Host-engagement-guest-AU',
      '',
      expect.objectContaining({ maxAge: 0, path: '/', secure: true }),
    );
    expect(jar.set).toHaveBeenCalledTimes(2);
  });

  describe('with a measurement ID for the Market', () => {
    beforeEach(() => {
      vi.stubEnv('STOREFRONT_GA4_IDS', 'AU=G-ABC123XYZ9');
    });

    it('keeps Analytics on when the buyer chose it', async () => {
      await saveConsent(false, true);
      expect(jar.set).toHaveBeenCalledWith('sf-consent', 'v2.p0.a1', expect.anything());
    });

    it('deletes _ga and _ga_* when Analytics is withdrawn, and only those', async () => {
      jar.getAll.mockReturnValue([
        { name: '_ga' },
        { name: '_ga_ABC123XYZ9' },
        { name: '_gat' },
        { name: '__Host-engagement-guest-AU' },
        { name: 'sf-palette' },
      ]);
      await saveConsent(true, false);
      expect(jar.set).toHaveBeenCalledWith('sf-consent', 'v2.p1.a0', expect.anything());
      for (const name of ['_ga', '_ga_ABC123XYZ9'])
        expect(jar.set).toHaveBeenCalledWith(
          name,
          '',
          expect.objectContaining({ maxAge: 0, path: '/' }),
        );
      expect(jar.set).toHaveBeenCalledTimes(3);
    });

    it('does not keep Analytics for a host with no ID', async () => {
      incoming.host = 'other.localhost:3003';
      vi.stubEnv(
        'STOREFRONT_HOSTS',
        'http://storefront.localhost:3003=AU,http://other.localhost:3003=NZ',
      );
      await saveConsent(true, true);
      expect(jar.set).toHaveBeenCalledWith('sf-consent', 'v2.p1.a0', expect.anything());
    });
  });
});

describe('cookie bar', () => {
  it('is a labelled region with Accept, Reject and Settings of equal weight', () => {
    withIntl(<ConsentBar initial={null} />);
    const region = screen.getByRole('region', { name: 'Cookies on Mondapac' });
    expect(screen.queryByRole('dialog')).toBeNull();
    const accept = screen.getByRole('button', { name: 'Accept all' });
    const reject = screen.getByRole('button', { name: 'Necessary only' });
    // The Settings button of the tablet and desktop bar (the phone's compact bar has an inline
    // link of the same name, below).
    const settings = region.querySelector<HTMLAnchorElement>('.consent-actions a')!;
    expect(settings.textContent).toBe('Cookie settings');
    expect(settings.getAttribute('href')).toBe('/cookies');
    expect(new Set([accept.className, reject.className, settings.className])).toEqual(
      new Set(['btn']),
    );
    expect(region.contains(document.activeElement)).toBe(false);
  });

  it('carries the compact phone summary with Cookie settings as an inline link', () => {
    withIntl(<ConsentBar initial={null} />);
    const short = document.querySelector('.consent-short')!;
    expect(short.textContent).toBe(
      'We use cookies to run the shop and, if you agree, to suggest products. Cookie settings',
    );
    const links = screen.getAllByRole('link', { name: 'Cookie settings' });
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/cookies', '/cookies']);
    expect(short.querySelector('a')?.className).toBe('');
  });

  it('does not count Escape as a choice', () => {
    withIntl(<ConsentBar initial={null} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(jar.set).not.toHaveBeenCalled();
    expect(screen.getByRole('region')).toBeTruthy();
  });

  it.each([
    ['Accept all', 'v2.p1.a0'],
    ['Necessary only', 'v2.p0.a0'],
  ])('%s saves the choice and closes', async (name, value) => {
    withIntl(<ConsentBar initial={null} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name }));
      await Promise.resolve();
    });
    expect(jar.set).toHaveBeenCalledWith('sf-consent', value, expect.anything());
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('stays open with an error when saving fails', async () => {
    jar.set.mockImplementationOnce(() => {
      throw new Error('offline');
    });
    withIntl(<ConsentBar initial={null} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Accept all' }));
      await Promise.resolve();
    });
    expect(screen.getByRole('alert').textContent).toBe(messages.consent.error);
    expect(screen.getByRole('region')).toBeTruthy();
  });

  it('closes when the layout passes a choice saved elsewhere', () => {
    const view = withIntl(<ConsentBar initial={null} />);
    expect(screen.getByRole('region')).toBeTruthy();
    view.rerender(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <ConsentBar initial={{ personalization: true, analytics: false }} />
      </NextIntlClientProvider>,
    );
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('is not shown once chosen, nor on the cookie settings page', () => {
    withIntl(<ConsentBar initial={{ personalization: false, analytics: false }} />);
    expect(screen.queryByRole('region')).toBeNull();
    cleanup();
    nav.pathname = '/cookies';
    withIntl(<ConsentBar initial={null} />);
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('is not shown on the page editor preview, which an admin sees inside the panel', () => {
    nav.pathname = '/page-preview';
    withIntl(<ConsentBar initial={null} />);
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('is not shown on the popup preview, which an admin sees inside the panel', () => {
    nav.pathname = '/popup-preview';
    withIntl(<ConsentBar initial={null} />);
    expect(screen.queryByRole('region')).toBeNull();
  });
});

describe('cookie settings', () => {
  it('starts off without a choice and saves Personalization on', async () => {
    withIntl(<CookieSettings initial={null} />);
    const toggle = screen.getByRole<HTMLInputElement>('switch', { name: /Personalization/ });
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save my choice' }));
      await Promise.resolve();
    });
    expect(jar.set).toHaveBeenCalledWith('sf-consent', 'v2.p1.a0', expect.anything());
    expect(screen.getByRole('status').textContent).toBe(messages.cookies.saved);
    expect(screen.queryByRole('switch', { name: /Analytics/ })).toBeNull();
  });

  it('withdraws an earlier Accept', async () => {
    jar.getAll.mockReturnValue([{ name: '__Host-engagement-guest-AU' }]);
    withIntl(<CookieSettings initial={{ personalization: true, analytics: false }} />);
    fireEvent.click(screen.getByRole('switch'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save my choice' }));
      await Promise.resolve();
    });
    expect(jar.set).toHaveBeenCalledWith('__Host-engagement-guest-AU', '', expect.anything());
    expect(screen.getByRole('status').textContent).toBe(messages.cookies.saved);
  });
});

describe('analytics in the cookie bar and settings', () => {
  beforeEach(() => {
    vi.stubEnv('STOREFRONT_GA4_IDS', 'AU=G-ABC123XYZ9');
  });

  it('Accept all turns both on when the Market has an ID', async () => {
    withIntl(<ConsentBar initial={null} analyticsAvailable />);
    expect(document.querySelector('.consent-long')?.textContent).toContain('outside Australia');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Accept all' }));
      await Promise.resolve();
    });
    expect(jar.set).toHaveBeenCalledWith('sf-consent', 'v2.p1.a1', expect.anything());
  });

  it('shows an Analytics switch only where the Market has an ID, with the disclosure', () => {
    withIntl(<CookieSettings initial={null} analyticsAvailable />);
    const toggle = screen.getByRole<HTMLInputElement>('switch', { name: /Analytics/ });
    expect(toggle.checked).toBe(false);
    expect(toggle.closest('label')?.textContent).toContain(
      'Analytics data is processed by Google outside Australia.',
    );
  });

  it('saves Personalization and Analytics separately', async () => {
    withIntl(<CookieSettings initial={null} analyticsAvailable />);
    fireEvent.click(screen.getByRole('switch', { name: /Analytics/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save my choice' }));
      await Promise.resolve();
    });
    expect(jar.set).toHaveBeenCalledWith('sf-consent', 'v2.p0.a1', expect.anything());
  });
});

describe('campaign links in the cookie choice (owner decision 24 Dec 2026)', () => {
  const kept = () => jar.set.mock.calls.find(([name]) => name === 'sf-campaign');
  beforeEach(() => {
    links.counting = true;
  });
  afterEach(() => {
    forgetPendingLink();
    window.history.replaceState(null, '', '/');
  });

  it('asks a buyer who chose before only where the Market counts links', () => {
    const before = consentOf('v2.p1.a1');
    expect(before).toEqual({ personalization: true, analytics: true });
    expect(mustAsk(before, false)).toBe(false);
    expect(mustAsk(before, true)).toBe(true);
    for (const value of ['v2.p1.a1.c1', 'v2.p1.a1.c0']) {
      expect(consentValue(consentOf(value)!)).toBe(value);
      expect(mustAsk(consentOf(value), true)).toBe(false);
    }
    expect(mustAsk(null, false)).toBe(true);
    expect(consentOf('v2.p1.a1.c2')).toBeNull();
  });

  it('says so in the bar only where the Market counts links', () => {
    withIntl(<ConsentBar initial={null} />);
    expect(screen.getByRole('region').textContent).not.toMatch(/campaign link/);
    cleanup();
    for (const analytics of [false, true]) {
      withIntl(<ConsentBar initial={null} analyticsAvailable={analytics} campaignsAvailable />);
      for (const form of ['.consent-long', '.consent-short'])
        // Named after the words that ask, never as something done anyway.
        expect(document.querySelector(form)?.textContent).toMatch(
          /(With your permission|if you agree).*campaign link/,
        );
      cleanup();
    }
  });

  it.each([
    ['Accept all', 'v2.p1.a0.c1', true],
    ['Necessary only', 'v2.p0.a0.c0', false],
  ])('%s decides about the link the buyer came by', async (name, value, remembered) => {
    window.history.replaceState(null, '', '/offers?cl=eid-bread');
    withIntl(<ConsentBar initial={null} campaignsAvailable />);
    await waitFor(() => expect(window.location.search).toBe(''));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name }));
      await Promise.resolve();
    });
    expect(jar.set).toHaveBeenCalledWith('sf-consent', value, expect.anything());
    if (remembered) {
      expect(kept()?.[1]).toMatch(/^eid-bread\.\d{10}$/);
      expect(kept()?.[2]).toMatchObject({ maxAge: 604800, httpOnly: true, secure: true });
    } else expect(kept()).toBeUndefined();
  });

  it('has a switch of its own in the settings, off at first', async () => {
    window.history.replaceState(null, '', '/cookies?cl=eid-bread');
    takePendingLink();
    withIntl(<CookieSettings initial={null} campaignsAvailable />);
    const toggle = screen.getByRole<HTMLInputElement>('switch', { name: /Campaign links/ });
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save my choice' }));
      await Promise.resolve();
    });
    expect(jar.set).toHaveBeenCalledWith('sf-consent', 'v2.p0.a0.c1', expect.anything());
    expect(kept()?.[1]).toMatch(/^eid-bread\./);
    cleanup();
    withIntl(<CookieSettings initial={null} />);
    expect(screen.queryByRole('switch', { name: /Campaign links/ })).toBeNull();
  });

  it('removes the remembered link when the buyer refuses, and keeps it otherwise', async () => {
    jar.getAll.mockReturnValue([{ name: 'sf-campaign' }]);
    await saveConsent(true, false, true);
    expect(kept()).toBeUndefined();
    await saveConsent(true, false, false);
    expect(kept()).toEqual(['sf-campaign', '', expect.objectContaining({ maxAge: 0 })]);
  });

  it('remembers nothing with Global Privacy Control, a bad link or a Market that counts none', async () => {
    await saveConsent(true, false, true, 'eid\r\nbread');
    incoming.gpc = true;
    await saveConsent(true, false, true, 'eid-bread');
    incoming.gpc = false;
    links.counting = false;
    await saveConsent(true, false, true, 'eid-bread');
    expect(jar.set).toHaveBeenLastCalledWith('sf-consent', 'v2.p1.a0', expect.anything());
    expect(kept()).toBeUndefined();
  });
});

describe('quick sign-in with Google in the cookie choice (guest sign-up PR 4.1c)', () => {
  beforeEach(() => {
    oneTap.on = true;
  });

  it('keeps a fourth answer that is absent until the buyer was asked', () => {
    for (const value of ['v2.p1.a1', 'v2.p1.a1.g1', 'v2.p0.a0.c1.g0', 'v2.p0.a0.c0.g1'])
      expect(consentValue(consentOf(value)!)).toBe(value);
    expect(consentOf('v2.p1.a1.c1')).not.toHaveProperty('google');
    expect(consentOf('v2.p1.a1.g1.c1')).toBeNull();
    expect(consentOf('v2.p1.a1.g2')).toBeNull();
    expect(mustAsk(consentOf('v2.p1.a1.c1'), true, false)).toBe(false);
    expect(mustAsk(consentOf('v2.p1.a1.c1'), true, true)).toBe(true);
    expect(mustAsk(consentOf('v2.p1.a1.c1.g0'), true, true)).toBe(false);
  });

  it('says in the bar that Google learns of the visit, only while it is on', () => {
    withIntl(<ConsentBar initial={null} />);
    expect(screen.getByRole('region').textContent).not.toMatch(/Google/);
    cleanup();
    withIntl(<ConsentBar initial={consentOf('v2.p1.a0')} googleAvailable />);
    for (const form of ['.consent-long', '.consent-short'])
      expect(document.querySelector(form)?.textContent).toMatch(
        /(With your permission|[Ii]f you agree)[^.]*quick sign-in with Google.*(learns|tells Google)/,
      );
    // The way back is said last, so it covers Google too.
    expect(document.querySelector('.consent-long')?.textContent).toMatch(/at any time too\.$/);
    expect(document.querySelector('.consent-short')?.textContent).toMatch(/Cookie settings$/);
  });

  it.each([
    ['Accept all', 'v2.p1.a0.g1'],
    ['Necessary only', 'v2.p0.a0.g0'],
  ])('%s answers it', async (name, value) => {
    withIntl(<ConsentBar initial={null} googleAvailable />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name }));
      await Promise.resolve();
    });
    expect(jar.set).toHaveBeenCalledWith('sf-consent', value, expect.anything());
  });

  it.each([
    ['the bar', <ConsentBar key="bar" initial={null} />, 'Accept all', 'v2.p1.a0'],
    ['the settings', <CookieSettings key="set" initial={null} />, 'Save my choice', 'v2.p0.a0'],
  ])('keeps no answer to a question %s did not ask', async (_, shown, name, value) => {
    // Drawn while One Tap was off or could not be read; it is on when the buyer presses.
    withIntl(shown);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name }));
      await Promise.resolve();
    });
    expect(jar.set).toHaveBeenCalledWith('sf-consent', value, expect.anything());
    expect(mustAsk(consentOf(value), false, true)).toBe(true);
  });

  it('has a switch of its own in the settings, off at first', async () => {
    withIntl(<CookieSettings initial={null} googleAvailable />);
    const toggle = screen.getByRole<HTMLInputElement>('switch', {
      name: /Quick sign-in with Google/,
    });
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save my choice' }));
      await Promise.resolve();
    });
    expect(jar.set).toHaveBeenCalledWith('sf-consent', 'v2.p0.a0.g1', expect.anything());
    cleanup();
    withIntl(<CookieSettings initial={null} />);
    expect(screen.queryByRole('switch', { name: /Google/ })).toBeNull();
  });

  it('removes the cookie of Google’s window with a no, and keeps no yes while it is off', async () => {
    jar.getAll.mockReturnValue([{ name: 'g_state' }]);
    const gone = () => jar.set.mock.calls.filter(([name]) => name === 'g_state');
    await saveConsent(false, false, false, null, true);
    expect(gone()).toEqual([]);
    await saveConsent(false, false, false, null, false);
    expect(gone()).toEqual([['g_state', '', expect.objectContaining({ maxAge: 0, path: '/' })]]);
    oneTap.on = false;
    await saveConsent(false, false, false, null, true);
    expect(jar.set).toHaveBeenCalledWith('sf-consent', 'v2.p0.a0', expect.anything());
    expect(gone()).toHaveLength(2);
  });
});

describe('the cookie beside the text of the cookie bar', () => {
  it('is decoration: hidden from a screen reader, and the region keeps its name', () => {
    const { container } = withIntl(<ConsentBar initial={null} />);
    const icon = container.querySelector('.consent-lead > svg.consent-icon');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('region', { name: messages.consent.title })).toBeTruthy();
  });
});
