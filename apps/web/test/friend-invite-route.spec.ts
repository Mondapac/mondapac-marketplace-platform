import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { menuPathOf } from '../src/storefront/mega-menu-path.ts';

// `/invite/friend/<code>` on the server (marketing plan PR 3.4): the page only while a program is
// really on, and an address that is never indexed, printed or passed on.

const HOST = 'storefront.localhost:3003';
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ host: HOST })),
  cookies: () => Promise.resolve({ has: () => false, get: () => undefined }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('next-intl/server', () => ({
  getTranslations: (namespace: string) =>
    Promise.resolve((key: string, values?: { store: string }) =>
      values === undefined ? `${namespace}.${key}` : `${key} ${values.store}`,
    ),
}));
vi.mock('../src/invite/friend-invite.tsx', () => ({
  FriendInvite: () => null,
  FriendInviteUnread: () => 'unread',
}));
vi.mock('../src/seo/metadata.ts', () => ({
  seoDescription: () => Promise.resolve('words'),
  pageMetadata: (page: object) =>
    Promise.resolve({ ...page, alternates: { canonical: '/' }, openGraph: { url: '/' } }),
}));

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const answer = (status: number, body: unknown) =>
  fetchMock.mockImplementation(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
const OFFER = {
  refereeRewardMinor: '1000',
  referee: {
    creditMinor: '1000',
    couponMinor: null,
    couponDays: null,
    couponMinSpendMinor: null,
  },
  currency: 'AUD',
  minFirstOrderMinor: '0',
  qualifyWithinDays: 30,
};

const page = async (code: string) => {
  const module = await import('../app/(shop)/invite/friend/[code]/page.tsx');
  return module.default({ params: Promise.resolve({ code }) });
};

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('API_BASE_URL', 'http://localhost:3000');
  vi.stubEnv('STOREFRONT_HOSTS', `http://${HOST}=AU`);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe('/invite/friend/<code>', () => {
  it('shows what the invite gives, and tells the API nothing of the code', async () => {
    answer(200, OFFER);
    const drawn = await page('ABCDEFGH2345');
    expect(drawn.props).toMatchObject({
      code: 'ABCDEFGH2345',
      offer: { reward: { total: { amount: 1000, currency: 'AUD' } }, minOrder: null, days: 30 },
    });
    expect(fetchMock.mock.calls).toHaveLength(1);
    expect(fetchMock.mock.calls[0]![0]).toMatch(/\/promotions\/referral-offer$/);
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain('ABCDEFGH2345');
  });

  it.each([
    ['no program is on', { code: 'promotions.not-found' }],
    ['promotions are off', { code: 'promotions.disabled' }],
  ])('leads home with a note while %s', async (_name, body) => {
    answer(404, body);
    await expect(page('ABCDEFGH2345')).rejects.toThrow('REDIRECT /?invite=invalid');
  });

  it.each([
    ['the API is away', 503, {}],
    ['the API has no key for codes', 503, { code: 'promotions.unavailable' }],
    ['the route is not there', 404, {}],
    ['there are too many requests', 429, { code: 'request.throttled' }],
    ['the answer cannot be read', 200, { ...OFFER, currency: null }],
  ])('stays at the link and says to try again while %s', async (_name, status, body) => {
    answer(status, body);
    const drawn = await page('ABCDEFGH2345');
    expect((drawn.type as () => unknown)()).toBe('unread');
    expect(JSON.stringify(drawn.props)).not.toContain('ABCDEFGH2345');
  });

  it('stays at the link when the API cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    expect(((await page('ABCDEFGH2345')).type as () => unknown)()).toBe('unread');
  });

  it('asks nothing for a text that can be no code', async () => {
    await expect(page('a%20b')).rejects.toThrow('REDIRECT /?invite=invalid');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is not indexed, and its address is not printed, passed on or asked a menu for', async () => {
    const { generateMetadata } = await import('../app/(shop)/invite/friend/[code]/page.tsx');
    const head = await generateMetadata();
    expect(head).toMatchObject({
      name: 'friend.title store.title',
      noindex: true,
      referrer: 'no-referrer',
    });
    expect(head.alternates).toBeUndefined();
    expect(head.openGraph).toBeUndefined();
    expect(menuPathOf('/invite/friend/ABCDEFGH2345')).toBe('/other');
  });
});
