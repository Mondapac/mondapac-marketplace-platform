import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// `/account/club` on the server (membership plan, build PR 1.3): a real 404 while the club is off for
// the signed-in buyer, and the page when it is on or not known.

const request = vi.hoisted(() => ({ cookie: '' }));
const HOST = 'storefront.localhost:3003';
const SESSION = '__Host-session-customer-AU';

vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ host: HOST, cookie: request.cookie })),
  cookies: () => Promise.resolve({ has: (name: string) => request.cookie.startsWith(`${name}=`) }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve((key: string) => key),
  getLocale: () => Promise.resolve('en'),
}));
vi.mock('../src/account/account-area.tsx', () => ({ AccountArea: () => null }));
vi.mock('../src/account/club/club-page.tsx', () => ({ ClubPage: () => null }));
vi.mock('../src/seo/metadata.ts', () => ({
  accountMetadata: (page: string) => Promise.resolve({ title: page }),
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

/** The page as a new server process serves it: its configuration is read once. */
const page = async () => import('../app/(shop)/account/club/page.tsx');

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('API_BASE_URL', 'http://localhost:3000');
  vi.stubEnv('STOREFRONT_HOSTS', `http://${HOST}=AU`);
  vi.stubGlobal('fetch', fetchMock);
  request.cookie = `${SESSION}=t1`;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe('/account/club', () => {
  it('is a 404 while the club is off, with a title that does not name it', async () => {
    answer(404, { statusCode: 404, code: 'memberships.club-closed' });
    const { default: Page, generateMetadata } = await page();
    await expect(Page()).rejects.toThrow('NOT_FOUND');
    expect(await generateMetadata()).toEqual({ title: 'overview' });
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain(
      'http://localhost:3000/memberships/me/club',
    );
  });

  it.each([
    ['on', 200, { state: 'known', club: {} }],
    ['on with an unknown level', 200, { state: 'unknown', club: null }],
    ['not readable now', 503, { code: 'memberships.unavailable' }],
  ])('is served while the club is %s', async (_name, status, body) => {
    answer(status, body);
    const { default: Page, generateMetadata } = await page();
    await expect(Page()).resolves.toBeTruthy();
    expect(await generateMetadata()).toEqual({ title: status === 200 ? 'club' : 'overview' });
  });

  it('shows a visitor who is not signed in the log-in page, without asking for a club', async () => {
    request.cookie = '';
    const { default: Page, generateMetadata } = await page();
    await expect(Page()).resolves.toBeTruthy();
    expect(await generateMetadata()).toEqual({ title: 'overview' });
    const asked = fetchMock.mock.calls.filter(([url]) => url.includes('memberships'));
    expect(asked).toEqual([]);
  });

  it('does not exist in the sample store', async () => {
    vi.stubEnv('API_BASE_URL', '');
    const { default: Page } = await page();
    await expect(Page()).rejects.toThrow('NOT_FOUND');
  });
});
