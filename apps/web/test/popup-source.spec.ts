import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRead } from '../src/storefront/api.ts';

// The server side of the popup read: which page it asks the API for, by the id behind the slug of
// a store or a landing page (popup upgrade PR 4.1), and that every failure is no popup.

const reads = vi.hoisted(() => ({
  answers: new Map<string, ApiRead<unknown>>(),
  paths: [] as string[],
  locale: 'en',
}));

vi.mock('../src/storefront/api.ts', () => ({
  apiGet: (path: string) => {
    reads.paths.push(path);
    return Promise.resolve(reads.answers.get(path) ?? { kind: 'failed' });
  },
}));
vi.mock('next-intl/server', () => ({
  getLocale: () => Promise.resolve(reads.locale),
  getTranslations: () => Promise.resolve((key: string) => key),
}));
vi.mock('../src/storefront/config.ts', () => ({
  storefrontApiConfig: () => ({ imageOrigin: 'https://img.example' }),
}));

const { loadPopups } = await import('../src/popup/popup-source.ts');

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const POPUP = '0f8fad5b-d9cb-469f-a165-708677289511';
const STORE = 'sellers/stores/al-noor';
const LANDING = 'storefront/landing/eid-2027';
const ok = (body: unknown): ApiRead<unknown> => ({ kind: 'ok', body });
const store = (over: object = {}) =>
  ok({
    slug: 'al-noor',
    sellerId: ID,
    name: 'Al-Noor',
    serviceAreaCode: 'brisbane',
    sellingSince: 2024,
    ...over,
  });
const popup = ok({
  popups: [
    {
      id: POPUP,
      versionNo: 1,
      format: 'modal',
      headline: 'Eid specials',
      ctaLabel: 'Shop',
      href: '/offers',
      trigger: 'delay',
      delaySeconds: 8,
      restDays: 7,
      maxViews: 3,
    },
  ],
});
const shown = async (path: string) => (await loadPopups(path, 'mobile')).popups.map(({ id }) => id);

beforeEach(() => {
  reads.answers.clear();
  reads.paths.length = 0;
  reads.locale = 'en';
});

describe('the popups of a store page', () => {
  it('are asked for by the id of the store', async () => {
    reads.answers.set(STORE, store());
    reads.answers.set(`storefront/popup?page=seller&id=${ID}&device=mobile`, popup);
    expect(await shown('/s/al-noor')).toEqual([POPUP]);
  });

  it.each([
    ['a store that is unknown or takes no orders now', { kind: 'failed', status: 404 } as const],
    ['a store without an id', store({ sellerId: undefined })],
    ['an answer that is not a store', ok({ sellerId: ID })],
  ])('are none for %s', async (_name, answer) => {
    reads.answers.set(STORE, answer);
    expect(await shown('/s/al-noor')).toEqual([]);
    expect(reads.paths).toEqual([STORE]);
  });
});

describe('the popups of a landing page', () => {
  it('are asked for by the id of the page, both in the language of the page itself', async () => {
    reads.locale = 'fa';
    reads.answers.set(`${LANDING}?language=fa`, ok({ kind: 'page', page: { id: ID } }));
    reads.answers.set(`storefront/popup?page=landing&id=${ID}&device=mobile&language=fa`, popup);
    expect(await shown('/l/eid-2027')).toEqual([POPUP]);
  });

  it.each([
    ['an old address', ok({ kind: 'redirect', to: '/l/eid-2028' })],
    ['a page buyers cannot open', { kind: 'failed', status: 404 } as const],
    ['a page without a usable id', ok({ kind: 'page', page: { id: '../x' } })],
  ])('are none for %s', async (_name, answer) => {
    reads.answers.set(LANDING, answer);
    expect(await shown('/l/eid-2027')).toEqual([]);
    expect(reads.paths).toEqual([LANDING]);
  });
});
