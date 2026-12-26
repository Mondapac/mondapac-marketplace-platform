import { describe, expect, it, vi } from 'vitest';
import { relaySession as relay } from '../src/storefront/session-relay.ts';
import { socialQuery } from '../src/storefront/social-sign-in-relay.ts';
import type { StorefrontApiConfig } from '../src/storefront/config.ts';

// Continue with Google through the buyer site's relay (buyer sign-in phase 1, PR 3): the start
// and the callback are navigations answered with redirects; only the session and flow cookies
// cross; the start may only go to Google; the callback lands on this host's /account.

const ORIGIN = 'https://storefront.au.mondapac.test';
const config: StorefrontApiConfig = {
  apiBaseUrl: 'http://api.test',
  hosts: [{ origin: ORIGIN, host: 'storefront.au.mondapac.test', marketId: 'AU' }],
  clientAddressKey: null,
  imageOrigin: null,
};
const quiet = () => undefined;
const urlOf = (url: string | URL | Request): string =>
  typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
const START = ['identity', 'customer', 'social', 'google', 'start'];
const CALLBACK = ['identity', 'customer', 'social', 'google', 'callback'];
const FLOW = '__Host-social-customer-AU';
const SESSION = '__Host-session-customer-AU';
const GUEST = '__Host-cart-guest-AU';

const nav = (path: string, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/${path}`, {
    method: 'GET',
    headers: { host: 'storefront.au.mondapac.test', ...headers },
  });
const redirectFrom = (location: string, cookies: string[] = []) => {
  const headers = new Headers({ location, 'content-type': 'text/plain' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response('Found', { status: 302, headers });
};
const GOOGLE_PAGE = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=s';
const flowSet = `${FLOW}=s${'A'.repeat(43)}; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Lax`;
const flowCleared = `${FLOW}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax`;
const sessionSet = `${SESSION}=tok; Max-Age=2592000; Path=/; Secure; HttpOnly; SameSite=Lax`;

describe('social sign-in relay: start', () => {
  it('redirects to Google with the flow cookie, passing only the intent', async () => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(redirectFrom(GOOGLE_PAGE, [flowSet, 'other=1; Path=/'])),
    );
    const answer = await relay(
      config,
      nav('identity/customer/social/google/start?intent=link&next=//evil&x=1', {
        'sec-fetch-site': 'same-origin',
        cookie: `${SESSION}=s; ${GUEST}=g; ${FLOW}=old; other=1`,
      }),
      START,
      upstream,
      quiet,
    );
    expect(upstream.mock.calls[0]![0]).toBe(
      'http://api.test/identity/customer/social/google/start?intent=link',
    );
    const sent = new Headers(upstream.mock.calls[0]![1]?.headers);
    expect(sent.get('cookie')).toBe(`${SESSION}=s; ${FLOW}=old`);
    expect(sent.get('x-market-id')).toBe('AU');
    expect(answer.status).toBe(302);
    expect(answer.headers.get('location')).toBe(GOOGLE_PAGE);
    expect(answer.headers.getSetCookie()).toEqual([flowSet]);
    expect(answer.headers.get('referrer-policy')).toBe('no-referrer');
    expect(answer.headers.get('cache-control')).toBe('private, no-store');
    expect(await answer.text()).toBe('');
  });

  it('refuses a redirect anywhere but Google', async () => {
    for (const location of [
      'https://evil.example/o/oauth2',
      'http://accounts.google.com/o/oauth2',
      'https://accounts.google.com.evil.example/',
      'not a url',
    ]) {
      const answer = await relay(
        config,
        nav('identity/customer/social/google/start', { 'sec-fetch-site': 'same-origin' }),
        START,
        () => Promise.resolve(redirectFrom(location, [flowSet])),
        quiet,
      );
      expect(answer.headers.get('location')).toBe(`${ORIGIN}/account?social=failed&via=google`);
      expect(answer.headers.getSetCookie()).toEqual([]);
    }
  });

  it("sends Facebook's start to Facebook only, and names it in the landing", async () => {
    const page = 'https://www.facebook.com/v26.0/dialog/oauth?client_id=1&state=s';
    for (const [target, landing] of [
      [page, page],
      [GOOGLE_PAGE, `${ORIGIN}/account?social=failed&via=facebook`],
    ] as const) {
      const answer = await relay(
        config,
        nav('identity/customer/social/facebook/start', { 'sec-fetch-site': 'same-origin' }),
        ['identity', 'customer', 'social', 'facebook', 'start'],
        () => Promise.resolve(redirectFrom(target, [flowSet])),
        quiet,
      );
      expect(answer.headers.get('location')).toBe(landing);
    }
  });

  it('refuses a start from another site', async () => {
    const upstream = vi.fn<typeof fetch>();
    const answer = await relay(
      config,
      nav('identity/customer/social/google/start', { 'sec-fetch-site': 'cross-site' }),
      START,
      upstream,
      quiet,
    );
    expect(upstream).not.toHaveBeenCalled();
    expect(answer.headers.get('location')).toBe(`${ORIGIN}/account?social=failed&via=google`);
  });

  it('lands on not-configured when the Market has no Google client', async () => {
    const answer = await relay(
      config,
      nav('identity/customer/social/google/start', { 'sec-fetch-site': 'same-origin' }),
      START,
      () =>
        Promise.resolve(
          new Response('{"code":"sign-in-provider.not-configured"}', { status: 404 }),
        ),
      quiet,
    );
    expect(answer.status).toBe(302);
    expect(answer.headers.get('location')).toBe(
      `${ORIGIN}/account?social=not-configured&via=google`,
    );
  });

  it('lands on failed when the API cannot be reached', async () => {
    const answer = await relay(
      config,
      nav('identity/customer/social/google/start'),
      START,
      () => Promise.reject(new Error('down')),
      quiet,
    );
    expect(answer.headers.get('location')).toBe(`${ORIGIN}/account?social=failed&via=google`);
  });

  it('relays no other provider, step or method', async () => {
    const upstream = vi.fn<typeof fetch>();
    for (const path of [
      ['identity', 'customer', 'social', 'apple', 'start'],
      ['identity', 'customer', 'social', 'google', 'finish'],
    ]) {
      const answer = await relay(config, nav(path.join('/')), path, upstream, quiet);
      expect(answer.status).toBe(404);
    }
    const post = await relay(
      config,
      new Request(`${ORIGIN}/api/identity/customer/social/google/start`, {
        method: 'POST',
        headers: {
          host: 'storefront.au.mondapac.test',
          'sec-fetch-site': 'same-origin',
          origin: ORIGIN,
        },
      }),
      START,
      upstream,
      quiet,
    );
    expect(post.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('social sign-in relay: callback', () => {
  const back = (outcome: string) =>
    `https://storefront.au.mondapac.test/account/sign-in?social=${outcome}`;

  it('accepts the cross-site navigation from Google and lands on this host with the outcome', async () => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(redirectFrom(back('signed-in'), [flowCleared, sessionSet])),
    );
    const answer = await relay(
      config,
      nav(
        'identity/customer/social/google/callback?state=abc_-1&code=4/0Ab-x.y&scope=email&authuser=0',
        {
          'sec-fetch-site': 'cross-site',
          cookie: `${FLOW}=s${'A'.repeat(43)}; other=1`,
        },
      ),
      CALLBACK,
      upstream,
      quiet,
    );
    expect(upstream.mock.calls[0]![0]).toBe(
      'http://api.test/identity/customer/social/google/callback?code=4%2F0Ab-x.y&state=abc_-1',
    );
    expect(new Headers(upstream.mock.calls[0]![1]?.headers).get('cookie')).toBe(
      `${FLOW}=s${'A'.repeat(43)}`,
    );
    expect(answer.status).toBe(302);
    expect(answer.headers.get('location')).toBe(`${ORIGIN}/account?social=signed-in&via=google`);
    expect(answer.headers.getSetCookie()).toEqual([flowCleared, sessionSet]);
    expect(answer.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('keeps only the outcome of the API target, rebuilt on this host', async () => {
    const answer = await relay(
      config,
      nav('identity/customer/social/google/callback?error=access_denied'),
      CALLBACK,
      () =>
        Promise.resolve(
          redirectFrom('https://evil.example/account/sign-in?social=cancelled&next=//x', [
            flowCleared,
          ]),
        ),
      quiet,
    );
    expect(answer.headers.get('location')).toBe(`${ORIGIN}/account?social=cancelled&via=google`);
  });

  it('lands on failed for a target that names no outcome we know', async () => {
    const answer = await relay(
      config,
      nav('identity/customer/social/google/callback'),
      CALLBACK,
      () => Promise.resolve(redirectFrom(back('pwned'), [flowCleared])),
      quiet,
    );
    expect(answer.headers.get('location')).toBe(`${ORIGIN}/account?social=failed&via=google`);
    expect(answer.headers.getSetCookie()).toEqual([flowCleared]);
  });

  it("turns the link callback's 401 (session ended) into sign-in-required", async () => {
    const answer = await relay(
      config,
      nav('identity/customer/social/google/callback?code=c&state=s'),
      CALLBACK,
      () => Promise.resolve(new Response('{"code":"session.invalid"}', { status: 401 })),
      quiet,
    );
    expect(answer.headers.get('location')).toBe(
      `${ORIGIN}/account?social=sign-in-required&via=google`,
    );
  });

  it('drops badly shaped query values', () => {
    const long = 'a'.repeat(2049);
    expect(
      socialQuery(`${ORIGIN}/x?code=${long}&state=has%20space&error=Bad-Error`, 'callback', true),
    ).toBe('');
    expect(socialQuery(`${ORIGIN}/x?intent=admin`, 'start', true)).toBe('');
    expect(socialQuery(`${ORIGIN}/x?intent=sign-in`, 'start', true)).toBe('?intent=sign-in');
  });

  it('passes where an account comes from and its group on, only as listed and never under GPC', async () => {
    const query = (text: string) => socialQuery(`${ORIGIN}/x?${text}`, 'start', true);
    expect(query('source=popup&arm=B')).toBe('?source=popup&arm=B');
    expect(query('source=checkout')).toBe('?source=checkout');
    expect(query('source=mail&arm=A')).toBe('');
    expect(query('source=popup&arm=C')).toBe('?source=popup');
    expect(query('arm=A')).toBe('');
    expect(socialQuery(`${ORIGIN}/x?source=popup&arm=A`, 'callback', true)).toBe('');
    const upstream = vi.fn<typeof fetch>(() => Promise.resolve(redirectFrom(GOOGLE_PAGE, [])));
    for (const gpc of ['1', '0']) {
      await relay(
        config,
        nav('identity/customer/social/google/start?intent=sign-in&source=popup&arm=A', {
          'sec-fetch-site': 'same-origin',
          'sec-gpc': gpc,
        }),
        START,
        upstream,
        quiet,
      );
    }
    const start = 'http://api.test/identity/customer/social/google/start?intent=sign-in';
    expect(upstream.mock.calls.map(([url]) => url)).toEqual([start, `${start}&source=popup&arm=A`]);
  });

  it('merges the guest cart into the account a Google sign-in opened', async () => {
    const calls: { url: string; headers: Headers; method: string }[] = [];
    const upstream = vi.fn<typeof fetch>((url, init) => {
      calls.push({
        url: urlOf(url),
        headers: new Headers(init?.headers),
        method: init?.method ?? 'GET',
      });
      if (urlOf(url).endsWith('/callback'))
        return Promise.resolve(redirectFrom(back('signed-up'), [flowCleared, sessionSet]));
      if (urlOf(url).endsWith('/identity/customer/session'))
        return Promise.resolve(Response.json({ email: 'a@b.c', csrfToken: 'csrf-9' }));
      return Promise.resolve(
        new Response('{}', {
          status: 200,
          headers: { 'set-cookie': `${GUEST}=; Max-Age=0; Path=/; Secure; HttpOnly` },
        }),
      );
    });
    const answer = await relay(
      config,
      nav('identity/customer/social/google/callback', {
        'sec-fetch-site': 'cross-site',
        cookie: `${FLOW}=f; ${GUEST}=guest-1`,
      }),
      CALLBACK,
      upstream,
      quiet,
    );
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET http://api.test/identity/customer/social/google/callback',
      'GET http://api.test/identity/customer/session',
      'POST http://api.test/cart/merge',
    ]);
    expect(calls[1]!.headers.get('cookie')).toBe(`${SESSION}=tok`);
    const merge = calls[2]!.headers;
    expect(merge.get('cookie')).toBe(`${SESSION}=tok; ${GUEST}=guest-1`);
    expect(merge.get('x-csrf-token')).toBe('csrf-9');
    expect(merge.get('sec-fetch-site')).toBe('same-origin');
    expect(merge.get('origin')).toBe(ORIGIN);
    expect(answer.headers.get('location')).toBe(`${ORIGIN}/account?social=signed-up&via=google`);
    expect(answer.headers.getSetCookie()).toEqual([
      flowCleared,
      sessionSet,
      `${GUEST}=; Max-Age=0; Path=/; Secure; HttpOnly`,
    ]);
  });

  it('skips the merge without a guest cart, and a failed merge never undoes the sign-in', async () => {
    const upstream = vi.fn<typeof fetch>((url) =>
      urlOf(url).endsWith('/callback')
        ? Promise.resolve(redirectFrom(back('signed-in'), [flowCleared, sessionSet]))
        : Promise.reject(new Error('down')),
    );
    const none = await relay(
      config,
      nav('identity/customer/social/google/callback'),
      CALLBACK,
      upstream,
      quiet,
    );
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(none.headers.get('location')).toBe(`${ORIGIN}/account?social=signed-in&via=google`);
    const failed = await relay(
      config,
      nav('identity/customer/social/google/callback', { cookie: `${GUEST}=g` }),
      CALLBACK,
      upstream,
      quiet,
    );
    expect(failed.headers.get('location')).toBe(`${ORIGIN}/account?social=signed-in&via=google`);
    expect(failed.headers.getSetCookie()).toEqual([flowCleared, sessionSet]);
  });

  it('never logs the query', async () => {
    const log = vi.fn();
    await relay(
      config,
      nav('identity/customer/social/google/callback?code=SECRETCODE&state=s'),
      CALLBACK,
      () => Promise.resolve(new Response('{}', { status: 500 })),
      log,
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain('SECRETCODE');
    expect(log).toHaveBeenCalled();
  });
});

describe('social providers read', () => {
  it('relays GET identity/customer/social/providers', async () => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ providers: ['google'] })),
    );
    const answer = await relay(
      config,
      nav('identity/customer/social/providers', { 'sec-fetch-site': 'same-origin' }),
      ['identity', 'customer', 'social', 'providers'],
      upstream,
      quiet,
    );
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ providers: ['google'] });
  });
});
