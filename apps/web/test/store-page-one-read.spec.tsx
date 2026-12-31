import type * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The head and the body of a store page need the same store and products. The products list is the
// heaviest read of the page, so one request reads it once. React's `cache` only works in a server
// request; here it is a memo by argument identity, as React's is: an object made anew per call
// would miss it and the count below would be 2.

vi.mock('react', async (original) => ({
  ...(await original<typeof React>()),
  cache: <A extends unknown[], R>(read: (...args: A) => R) => {
    const kept: { args: A; answer: R }[] = [];
    return (...args: A): R => {
      const hit = kept.find((entry) => entry.args.every((arg, i) => Object.is(arg, args[i])));
      if (hit !== undefined) return hit.answer;
      const answer = read(...args);
      kept.push({ args, answer });
      return answer;
    };
  },
}));
vi.mock('next-intl/server', () => ({
  getLocale: () => Promise.resolve('en'),
  getTranslations: () => Promise.resolve(Object.assign((key: string) => key, { has: () => false })),
}));

const reads: string[] = [];
vi.mock('../src/storefront/api.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiGet: (path: string) => {
    reads.push(path);
    if (path === 'sellers/stores/afg-hypermarket')
      return Promise.resolve({
        kind: 'ok',
        body: {
          slug: 'afg-hypermarket',
          name: 'AFG hypermarket',
          serviceAreaCode: 'greater-brisbane',
          sellingSince: 2026,
          minimumOrder: null,
        },
      });
    if (path.startsWith('search/products?'))
      return Promise.resolve({ kind: 'ok', body: { items: [], hasMore: false } });
    return Promise.resolve({ kind: 'failed', status: 503 });
  },
  apiGetBytes: () => Promise.resolve({ kind: 'failed' }),
}));

const { default: StorePage, generateMetadata } = await import('../app/(shop)/s/[slug]/page.tsx');

afterEach(() => {
  reads.length = 0;
});

describe('a store page', () => {
  it('reads the products once for its head and its body', async () => {
    const props = () => ({
      params: Promise.resolve({ slug: 'afg-hypermarket' }),
      searchParams: Promise.resolve({}),
    });

    await generateMetadata(props());
    await StorePage(props());

    expect(reads.filter((path) => path.startsWith('search/products?'))).toHaveLength(1);
  });
});
