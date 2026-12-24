import { beforeEach, describe, expect, it, vi } from 'vitest';

// `GET /api/popup`: the place comes from the buyer's own cookie, and never from, or back to, the page.

const jar = vi.hoisted(() => ({ value: undefined as string | undefined }));
const loadPopups = vi.hoisted(() => vi.fn());
vi.mock('next/headers', () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) =>
        name === 'sf-deliver-to' && jar.value !== undefined ? { value: jar.value } : undefined,
    }),
}));
vi.mock('../src/popup/popup-source.ts', () => ({
  loadPopups,
  isDevice: (value: string | null) => value === 'desktop' || value === 'mobile',
}));

/** The answer of `loadPopups`, handed on as it is. */
const ANSWER = { popups: [], globalRestDays: 2, holdWithCart: true };

const { GET } = await import('../app/api/popup/route.ts');
const get = (query: string) => GET(new Request(`https://shop.example/api/popup?${query}`));

beforeEach(() => {
  jar.value = undefined;
  loadPopups.mockReset().mockResolvedValue(ANSWER);
});

describe('GET /api/popup', () => {
  it('hands on the postcode of the chosen place, and answers without it', async () => {
    jar.value = 'Kedron|4031';
    const response = await get('path=/&device=mobile');
    expect(loadPopups).toHaveBeenCalledWith('/', 'mobile', '4031');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual(ANSWER);
  });

  it.each([
    ['no place was chosen', undefined],
    ['the cookie is not one we wrote', '4031'],
  ])('knows no place when %s', async (_name, value) => {
    jar.value = value;
    await get('path=/&device=mobile&postcode=4000');
    expect(loadPopups).toHaveBeenCalledWith('/', 'mobile', null);
  });
});
