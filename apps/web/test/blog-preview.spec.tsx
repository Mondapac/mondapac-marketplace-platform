// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { isPagePreviewPath } from '../src/page-preview/frame-origins.ts';
import {
  postPreviewFrom,
  postPreviewToken,
  previewImageBuilder,
} from '../src/blog-preview/preview-model.ts';
import { parseStorefrontApiConfig, type StorefrontApiConfig } from '../src/storefront/config.ts';

// The buyer site's side of the blog post preview (blog upgrade PR 4.5): only a token of the right
// shape leaves; the answer is read with the public post parser; the picture key and link id are
// checked before they reach a picture URL; the route is never cached, indexed, framed or sent with
// a Referer; the spent token leaves the address.

const TOKEN = `mbp1_${'a'.repeat(43)}`;
const KEY = `mbi1_${'b'.repeat(43)}`;
const POST = '01990000-0000-7000-8000-0000000000b1';
const PREVIEW = '01990000-0000-7000-8000-0000000000b2';
const IMAGE = '01990000-0000-7000-8000-0000000000b3';
const config = parseStorefrontApiConfig({
  API_BASE_URL: 'http://localhost:3000',
  STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU',
}) as StorefrontApiConfig;

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const answer = (over: object = {}) => ({
  versionState: 'draft',
  versionNo: 2,
  post: {
    id: POST,
    kind: 'news',
    slug: 'eid-lamb',
    title: 'Slow-roast lamb for Eid',
    excerpt: 'A five-hour roast.',
    coverImageId: IMAGE,
    coverAlt: 'Lamb',
    category: null,
    tags: [],
    authorDisplay: 'Mondapac team',
    sellerId: null,
    featured: false,
    publishedAt: null,
    event: null,
    body: [{ type: 'paragraph', text: 'Eid lunch is the one meal everyone remembers.' }],
    seoTitle: null,
    seoDescription: null,
    links: [],
  },
  images: { previewId: PREVIEW, key: KEY, until: '2026-12-23T20:00:00Z' },
  ...over,
});

describe('the blog post preview answer', () => {
  it('sends only a token of the right shape', () => {
    expect(postPreviewToken(TOKEN)).toBe(TOKEN);
    for (const bad of [undefined, '', 'mbp1_short', `mpp1_${'a'.repeat(43)}`, `${TOKEN}x`, KEY]) {
      expect(postPreviewToken(bad)).toBeNull();
    }
  });

  it('reads the version with the public post parser, and its state and number', () => {
    const read = postPreviewFrom(answer());
    expect(read).toMatchObject({
      kind: 'post',
      state: 'draft',
      versionNo: 2,
      post: { id: POST, title: 'Slow-roast lamb for Eid', cover: { imageId: IMAGE } },
      images: { previewId: PREVIEW, key: KEY },
    });
    expect(postPreviewFrom(answer({ versionState: 'in_review' }))).toMatchObject({
      state: 'in_review',
    });
  });

  it('fails on a shape that is not a preview, and drops a picture key it cannot trust', () => {
    for (const bad of [
      null,
      answer({ versionState: 'published' }),
      answer({ versionNo: 0 }),
      answer({ post: { id: 'x' } }),
    ]) {
      expect(postPreviewFrom(bad)).toEqual({ kind: 'failed' });
    }
    for (const images of [
      { previewId: 'x', key: KEY },
      { previewId: PREVIEW, key: TOKEN },
      { previewId: PREVIEW, key: `${KEY}"` },
      null,
    ]) {
      expect(postPreviewFrom(answer({ images }))).toMatchObject({ kind: 'post', images: null });
    }
  });

  it('builds picture URLs on the preview picture route with the key, UUIDs only', () => {
    const url = previewImageBuilder('https://img.example', 'AU', {
      previewId: PREVIEW,
      key: KEY,
    })!;
    expect(url(IMAGE, 'large')).toBe(
      `https://img.example/blog/preview-images/AU/${PREVIEW}/${IMAGE}/large?key=${KEY}`,
    );
    expect(url('../x', 'thumb')).toBeUndefined();
    expect(previewImageBuilder(null, 'AU', { previewId: PREVIEW, key: KEY })).toBeNull();
    expect(previewImageBuilder('https://img.example', 'AU', null)).toBeNull();
    expect(
      previewImageBuilder('https://img.example', 'au', { previewId: PREVIEW, key: KEY }),
    ).toBeNull();
  });
});

describe('the blog post preview route', () => {
  it('is a preview path, exactly', () => {
    expect(isPagePreviewPath('/blog-preview')).toBe(true);
    expect(isPagePreviewPath('/blog-preview/')).toBe(true);
    expect(isPagePreviewPath('/blog-preview/x')).toBe(false);
    expect(isPagePreviewPath('/blog/preview')).toBe(false);
  });

  it('answers private, no-store, noindex and referrer-free, and never in a frame', async () => {
    vi.stubEnv('PAGE_PREVIEW_FRAME_ORIGINS', 'AU=http://admin.localhost:3002');
    vi.resetModules();
    vi.doMock('../src/storefront/config.ts', async (importOriginal) => ({
      ...(await importOriginal<object>()),
      storefrontApiConfig: () => config,
    }));
    const { proxy } = await import('../proxy.ts');
    const answer = await proxy(
      new NextRequest(`http://storefront.localhost:3003/blog-preview?token=${TOKEN}`, {
        headers: { host: 'storefront.localhost:3003' },
      }),
    );
    expect(answer.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(answer.headers.get('Cache-Control')).toBe('private, no-store');
    expect(answer.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(answer.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    vi.doUnmock('../src/storefront/config.ts');
  });

  it('takes the spent token out of the address', async () => {
    const { ForgetPreviewToken } = await import('../src/page-preview/forget-token.tsx');
    window.history.replaceState(null, '', `/blog-preview?token=${TOKEN}`);
    render(<ForgetPreviewToken path="/blog-preview" />);
    expect(window.location.pathname + window.location.search).toBe('/blog-preview');
  });
});
