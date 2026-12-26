import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// SEO package 5 follow-up. A `loading.tsx` flushes the page shell with HTTP 200 before the page has
// read anything, so a route that can answer 404 or a redirect must not sit under one; every other
// route of the shop that reads data must have one, or its page stays blank until the read is done.
// Checkout is a document of its own, in another route group, and has none (see its test below).
const app = (path: string) =>
  new URL(
    `../app/${path.startsWith('checkout/') ? '(checkout)' : '(shop)'}/${path}`,
    import.meta.url,
  );

describe('loading boundaries', () => {
  it.each([
    '(home)/loading.tsx',
    'cart/loading.tsx',
    'account/(member)/(pages)/loading.tsx',
    'account/personalization/loading.tsx',
    'c/loading.tsx',
    'search/loading.tsx',
    'brands/loading.tsx',
    'sellers/loading.tsx',
  ])('has %s', (path) => {
    expect(existsSync(app(path))).toBe(true);
  });

  it('puts the home page, the cart and the account pages under one', () => {
    expect(existsSync(app('(home)/page.tsx'))).toBe(true);
    expect(existsSync(app('page.tsx'))).toBe(false);
    for (const page of ['addresses', 'delete', 'lists', 'reviews', 'settings', 'orders']) {
      expect(existsSync(app(`account/(member)/(pages)/${page}/page.tsx`))).toBe(true);
    }
  });

  it('keeps every route that answers 404 or a redirect from its page free of one', () => {
    // No loading.tsx here or above: not at the root, not in the routes themselves.
    for (const path of [
      'loading.tsx',
      'p/loading.tsx',
      'p/[id]/loading.tsx',
      's/loading.tsx',
      's/[slug]/loading.tsx',
      'account/loading.tsx',
      'account/(member)/loading.tsx',
      'account/club/loading.tsx',
      'account/(member)/orders/loading.tsx',
      'account/(member)/orders/[id]/loading.tsx',
      // The blog: a post, category or tag answers 404 or 308 (blog upgrade PR 4.3).
      'blog/loading.tsx',
      'blog/[slug]/loading.tsx',
      'blog/category/loading.tsx',
      'blog/category/[slug]/loading.tsx',
      'blog/tag/loading.tsx',
      'blog/tag/[slug]/loading.tsx',
    ]) {
      expect(existsSync(app(path)), path).toBe(false);
    }
    expect(existsSync(app('account/(member)/orders/[id]/page.tsx'))).toBe(true);
  });

  // Every visit to checkout loads the document, and its layout already waits for what the page
  // reads, so a boundary saves no time. It costs: the page is streamed in hidden, and the store's
  // first update (the cart, the log-in) can come before React puts it in place. React then draws
  // the page a second time, and for a moment the document holds two of it.
  it('keeps checkout and the pages after Pay free of one', () => {
    for (const path of [
      'checkout/../loading.tsx',
      'checkout/loading.tsx',
      'checkout/confirmation/loading.tsx',
      'checkout/not-completed/loading.tsx',
      'checkout/success/loading.tsx',
    ]) {
      expect(existsSync(app(path)), path).toBe(false);
    }
    expect(existsSync(app('checkout/page.tsx'))).toBe(true);
  });
});
