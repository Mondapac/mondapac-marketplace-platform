import { describe, expect, it, vi } from 'vitest';
import {
  answerPreviewExit,
  answerPreviewLink,
  previewCookieValue,
  type PreviewPost,
} from './language-preview.ts';

const HOST = { origin: 'https://seller.example', marketId: 'AU' };
const TOKEN = `mlp1_${'t'.repeat(43)}`;
const COOKIE = `mlc1_${'c'.repeat(43)}`;
const NOW = Date.parse('2026-12-25T10:00:00Z');
const link = (query: string) => new URL(`https://seller.example/language-preview${query}`);
const redeemed = (body: unknown = { cookie: COOKIE, expiresAt: '2026-12-25T11:00:00Z' }) =>
  vi.fn<PreviewPost>(() => Promise.resolve({ status: 200, body }));

const goesHome = (response: Response) => {
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe('https://seller.example/');
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
};

describe('the preview link', () => {
  it('swaps the token for a cookie no script can read, until the preview ends', async () => {
    const post = redeemed();
    const response = await answerPreviewLink(HOST, link(`?token=${TOKEN}`), post, () => NOW);
    goesHome(response);
    expect(post).toHaveBeenCalledExactlyOnceWith('redeem', { token: TOKEN }, {});
    expect(response.headers.get('set-cookie')).toBe(
      `__Host-language-preview-AU=${COOKIE}; Path=/; Max-Age=3600; HttpOnly; Secure; SameSite=Lax`,
    );
  });

  it.each(['', '?token=', '?token=mlp1_short', `?token=${COOKIE}`])(
    'asks the API nothing for %s',
    async (query) => {
      const post = redeemed();
      const response = await answerPreviewLink(HOST, link(query), post, () => NOW);
      goesHome(response);
      expect(response.headers.get('set-cookie')).toBeNull();
      expect(post).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['a refusal', { status: 404, body: null }],
    ['no answer', null],
    [
      'a cookie of another shape',
      { status: 200, body: { cookie: 'x; Domain=a', expiresAt: '2026-12-25T11:00:00Z' } },
    ],
    [
      'an end that has passed',
      { status: 200, body: { cookie: COOKIE, expiresAt: '2026-12-25T09:00:00Z' } },
    ],
  ])('sets no cookie after %s', async (_name, answer) => {
    const response = await answerPreviewLink(
      HOST,
      link(`?token=${TOKEN}`),
      () => Promise.resolve(answer),
      () => NOW,
    );
    goesHome(response);
    expect(response.headers.get('set-cookie')).toBeNull();
  });
});

describe('Exit', () => {
  const own = { origin: HOST.origin, 'sec-fetch-site': 'same-origin' };
  const exit = (headers: Record<string, string>, cookie: string | undefined, post: PreviewPost) =>
    answerPreviewExit(HOST, { headers: new Headers(headers) }, cookie, post);

  it('ends the preview on the API and clears the cookie, also when the API is down', async () => {
    const post = vi.fn<PreviewPost>(() => Promise.resolve(null));
    const response = await exit(own, COOKIE, post);
    goesHome(response);
    expect(post).toHaveBeenCalledExactlyOnceWith('end', null, { 'x-language-preview': COOKIE });
    expect(response.headers.get('set-cookie')).toContain(
      '__Host-language-preview-AU=; Path=/; Max-Age=0',
    );
  });

  it.each<Record<string, string>>([
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': 'same-site' },
    { origin: 'https://evil.example' },
    { origin: 'null' },
  ])('does nothing for a form of another site: %o', async (headers) => {
    const post = redeemed();
    const response = await exit(headers, COOKIE, post);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('sends nothing to the API for a cookie of another shape', async () => {
    expect(previewCookieValue('mlc1_x')).toBeNull();
    const post = redeemed();
    const response = await exit(own, 'mlc1_x', post);
    expect(post).not.toHaveBeenCalled();
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
  });
});
