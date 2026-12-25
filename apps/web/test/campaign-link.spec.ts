// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  forgetPendingLink,
  isLinkSlug,
  pendingLink,
  rememberedLinkOf,
  takePendingLink,
} from '../src/campaign-link/campaign-link.ts';
import { openLink } from '../src/campaign-link/open-link.ts';
import { parseStorefrontApiConfig } from '../src/storefront/config.ts';

const HOST = 'storefront.localhost:3003';
const CONFIG = parseStorefrontApiConfig({
  API_BASE_URL: 'http://localhost:3000',
  STOREFRONT_HOSTS: `http://${HOST}=AU`,
});
const NOW = 1_766_570_400_500;
const VISIT = { host: HOST, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
const COOKIE = { name: 'sf-campaign', value: 'eid-bread.1766570400' };

const fetched = vi.fn<typeof fetch>();
const answer = (body: object, status = 200) =>
  fetched.mockImplementation(() => Promise.resolve(Response.json(body, { status })));
const open = (consent?: string, headers: Record<string, string> = VISIT, slug = 'eid-bread') =>
  openLink(CONFIG, new Headers(headers), consent, slug, () => NOW);
const sent = () => JSON.parse(fetched.mock.calls[0]?.[1]?.body as string) as unknown;

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  fetched.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('opening /go/<slug>', () => {
  it('remembers the link for seven days for a buyer who agreed', async () => {
    answer({ path: '/offers', counts: true });
    const opened = await open('v2.p0.a0.c1');
    expect(opened).toEqual({
      location: '/offers',
      cookie: {
        ...COOKIE,
        options: { path: '/', sameSite: 'lax', secure: true, httpOnly: true, maxAge: 604800 },
      },
    });
    expect(fetched.mock.calls[0]?.[0]).toBe('http://localhost:3000/marketing/campaign-links/open');
    expect(sent()).toEqual({ slug: 'eid-bread', count: true });
  });

  it.each([undefined, 'v1.p1', 'v2.p1.a1'])(
    'stores nothing before the choice (%s): the link is only in the address',
    async (consent) => {
      answer({ path: '/offers?sort=price#top', counts: true });
      expect(await open(consent)).toEqual({
        location: '/offers?sort=price&cl=eid-bread#top',
        cookie: null,
      });
    },
  );

  it('leaves no trace for a buyer who refused, whatever else they accepted', async () => {
    answer({ path: '/offers', counts: true });
    expect(await open('v2.p1.a1.c0')).toEqual({ location: '/offers', cookie: null });
  });

  it('leaves no trace of an opening that does not count', async () => {
    answer({ path: '/offers', counts: false });
    expect(await open('v2.p1.a1.c1')).toEqual({ location: '/offers', cookie: null });
    expect(await open()).toEqual({ location: '/offers', cookie: null });
  });

  it('passes Global Privacy Control on and remembers nothing, whatever the API says', async () => {
    answer({ path: '/offers', counts: true });
    expect(await open('v2.p1.a1.c1', { ...VISIT, 'sec-gpc': '1' })).toEqual({
      location: '/offers',
      cookie: null,
    });
    expect(new Headers(fetched.mock.calls[0]?.[1]?.headers).get('sec-gpc')).toBe('1');
  });

  it.each([
    { host: HOST },
    { ...VISIT, 'sec-purpose': 'prefetch;prerender' },
    { ...VISIT, purpose: 'prefetch' },
    { ...VISIT, 'sec-fetch-dest': 'iframe' },
    { ...VISIT, 'sec-fetch-mode': 'no-cors' },
  ])('does not count what is not a visit (%o)', async (headers) => {
    answer({ path: '/offers', counts: false });
    await open(undefined, headers);
    expect(sent()).toEqual({ slug: 'eid-bread', count: false });
  });

  it.each([
    '//evil.example',
    '/\\evil.example',
    'https://evil.example',
    '/.//evil.example',
    7,
    null,
  ])('never leaves this site (%s)', async (path) => {
    answer({ path, counts: true });
    expect(await open('v2.p1.a1.c1')).toEqual({ location: '/', cookie: null });
  });

  it('leads home for a bad or unknown link, an API that fails and the sample site', async () => {
    const home = { location: '/', cookie: null };
    expect(await open(undefined, VISIT, '../cart')).toEqual(home);
    expect(fetched).not.toHaveBeenCalled();
    answer({ code: 'marketing.not-found' }, 404);
    expect(await open()).toEqual(home);
    fetched.mockRejectedValue(new TypeError('fetch failed'));
    expect(await open()).toEqual(home);
    expect(await openLink(null, new Headers(VISIT), undefined, 'eid-bread')).toEqual(home);
  });
});

describe('the link of a buyer who has not chosen', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    forgetPendingLink();
    window.history.replaceState(null, '', '/');
  });

  it('is known at once and leaves the address in a way the router notices', () => {
    window.history.replaceState({ __NA: true }, '', '/offers?sort=price&cl=eid-bread#top');
    takePendingLink();
    expect(pendingLink()).toBe('eid-bread');
    const replaced = vi.spyOn(window.history, 'replaceState');
    vi.runAllTimers();
    // Next.js ignores a change that carries its own state (`__NA`) and would put `cl` back.
    expect(replaced.mock.calls).toEqual([[null, '', '/offers?sort=price#top']]);
    expect(takePendingLink()).toBeUndefined();
    expect(pendingLink()).toBe('eid-bread');
  });

  it('changes no address after the effect was undone', () => {
    window.history.replaceState(null, '', '/offers?cl=eid-bread');
    takePendingLink()?.();
    vi.runAllTimers();
    expect(window.location.search).toBe('?cl=eid-bread');
  });

  it('is dropped when it is no link', () => {
    window.history.replaceState(null, '', '/offers?cl=%3Cb%3E');
    takePendingLink();
    vi.runAllTimers();
    expect(pendingLink()).toBeNull();
    expect(window.location.search).toBe('');
  });
});

describe('the shapes', () => {
  it('knows a slug and a remembered link', () => {
    expect(['eid', 'a-1', 'a'.repeat(40)].every(isLinkSlug)).toBe(true);
    expect(['ab', '-ab', 'ab-', 'A-b', 'a'.repeat(41), null].some(isLinkSlug)).toBe(false);
    expect(rememberedLinkOf(COOKIE.value)).toBe(COOKIE.value);
    for (const bad of ['eid-bread', 'eid-bread.1', 'eid\r\nx: 1.1766570400', '', null])
      expect(rememberedLinkOf(bad)).toBeNull();
  });
});
