// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ host: 'storefront.localhost:3003' })),
  cookies: () => Promise.resolve({ get: () => undefined }),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: (namespace: string) =>
    Promise.resolve(createTranslator({ locale: 'en', messages, namespace: namespace as 'store' })),
  getLocale: () => Promise.resolve('en'),
}));

import nextConfig from '../next.config.ts';
import {
  frameOriginFor,
  isPagePreviewPath,
  parseFrameOrigins,
  resetFrameOrigins,
} from '../src/page-preview/frame-origins.ts';
import { PreviewBar } from '../src/page-preview/preview-bar.tsx';
import {
  notesOf,
  previewFrom,
  previewToken,
  sliderNotesOf,
} from '../src/page-preview/preview-source.ts';
import { parseStorefrontApiConfig, type StorefrontApiConfig } from '../src/storefront/config.ts';
import { storefrontCsp } from '../src/security/storefront-csp.ts';

// The buyer site's side of the page preview (page editor PR 1.1): only the preview route may be
// framed, and only by the Market's admin origin; it is never cached, indexed or sent with a
// Referer; the token is checked for shape before it leaves; the answer is read with the public
// parsers and its notes are checked; the strip says which version this is and what buyers miss.

const config = parseStorefrontApiConfig({
  API_BASE_URL: 'http://localhost:3000',
  STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU',
}) as StorefrontApiConfig;
const TOKEN = `mpp1_${'a'.repeat(43)}`;
const ID = '01990000-0000-7000-8000-0000000000a2';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  resetFrameOrigins();
});

describe('who may frame the page preview', () => {
  it('reads MARKET=origin pairs, https only (http on *.localhost), each Market once', () => {
    expect(parseFrameOrigins(undefined)).toEqual({});
    expect(parseFrameOrigins(' ')).toEqual({});
    expect(
      parseFrameOrigins('AU=https://admin.example.com.au, ZZ=http://admin.localhost:3002'),
    ).toEqual({ AU: 'https://admin.example.com.au', ZZ: 'http://admin.localhost:3002' });
    for (const bad of [
      'AU',
      'au=https://admin.example',
      'AU=http://admin.example',
      'AU=https://admin.example/path',
      'AU=https://user@admin.example',
      'AU=*',
      "AU='self'",
      'AU=https://a.example,AU=https://b.example',
    ]) {
      expect(() => parseFrameOrigins(bad)).toThrow(/PAGE_PREVIEW_FRAME_ORIGINS/u);
    }
  });

  it('refuses an admin origin that is one of the buyer site origins', async () => {
    const { assertFrameOriginsApart } = await import('../src/page-preview/frame-origins.ts');
    const site = ['http://storefront.localhost:3003'];
    expect(() => assertFrameOriginsApart(site, 'AU=http://storefront.localhost:3003')).toThrow(
      /STOREFRONT_HOSTS origin/u,
    );
    expect(() => assertFrameOriginsApart(site, 'AU=http://admin.localhost:3002')).not.toThrow();
    expect(() => assertFrameOriginsApart(site, '')).not.toThrow();
  });

  it('opens frame-ancestors on the preview route only', () => {
    expect(isPagePreviewPath('/page-preview')).toBe(true);
    expect(isPagePreviewPath('/page-preview/x')).toBe(false);
    expect(isPagePreviewPath('/')).toBe(false);
    expect(storefrontCsp('n', false, null, false, false, 'https://admin.example')).toContain(
      'frame-ancestors https://admin.example;',
    );
    expect(storefrontCsp('n', false, null)).toContain("frame-ancestors 'none'");
  });

  it('keeps X-Frame-Options DENY on every path but the page and popup previews', async () => {
    const rules = await nextConfig.headers!();
    const deny = rules.find((rule) =>
      rule.headers.some((header) => header.key === 'X-Frame-Options'),
    )!;
    expect(deny.source).toBe('/((?!page-preview|popup-preview).*)');
    // Next anchors the source; the same lookahead as a plain regular expression.
    const pattern = /^\/(?:(?!page-preview|popup-preview).*)$/u;
    for (const path of ['/', '/cart', '/l/eid-gifts', '/info/about']) {
      expect(pattern.test(path)).toBe(true);
    }
    expect(pattern.test('/page-preview')).toBe(false);
    expect(pattern.test('/popup-preview')).toBe(false);
  });

  it('answers the route private, no-store, noindex and referrer-free, framed by the admin', async () => {
    vi.stubEnv('PAGE_PREVIEW_FRAME_ORIGINS', 'AU=http://admin.localhost:3002');
    vi.resetModules();
    vi.doMock('../src/storefront/config.ts', async (importOriginal) => ({
      ...(await importOriginal<object>()),
      storefrontApiConfig: () => config,
    }));
    const { proxy } = await import('../proxy.ts');
    const request = new NextRequest(
      `http://storefront.localhost:3003/page-preview?token=${TOKEN}`,
      {
        headers: { host: 'storefront.localhost:3003' },
      },
    );
    const answer = await proxy(request);
    expect(answer.headers.get('Content-Security-Policy')).toContain(
      'frame-ancestors http://admin.localhost:3002;',
    );
    expect(answer.headers.get('Cache-Control')).toBe('private, no-store');
    expect(answer.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(answer.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(frameOriginFor('ZZ')).toBeNull();
    vi.doUnmock('../src/storefront/config.ts');
  });
});

describe('the preview answer', () => {
  const answer = (over: object = {}) => ({
    version: 'draft',
    page: {
      kind: 'page',
      page: {
        kind: 'dynamic',
        key: null,
        slug: 'eid-gifts',
        templateKey: 'campaign-landing',
        title: 'Eid gifts',
        seo: {},
        linked: null,
        versionNo: 2,
        publishedAt: null,
        slots: [],
      },
    },
    showcases: { now: '2026-12-22T00:00:00Z', timeZone: 'Australia/Brisbane', showcases: [] },
    notes: [{ id: ID, name: 'Iftar favourites', status: 'draft', shown: true }],
    ...over,
  });

  it('sends only a token of the right shape', () => {
    expect(previewToken(TOKEN)).toBe(TOKEN);
    for (const bad of [undefined, '', 'mpp1_short', `mlp1_${'a'.repeat(43)}`, `${TOKEN}x`]) {
      expect(previewToken(bad)).toBeNull();
    }
  });

  it('reads the page in the public shape and draws only the templates it knows', () => {
    const read = previewFrom(answer());
    expect(read).toMatchObject({ kind: 'page', version: 'draft', draw: 'landing', key: null });
    expect(read.kind === 'page' && read.page.body).toEqual(answer().page);
    const home = answer();
    (home.page.page as Record<string, unknown>).templateKey = 'system.home';
    expect(previewFrom(home)).toMatchObject({ draw: 'home' });
    const category = answer();
    (category.page.page as Record<string, unknown>).templateKey = 'system.category';
    expect(previewFrom(category)).toEqual({ kind: 'failed' });
    const plans = answer();
    (plans.page.page as Record<string, unknown>).templateKey = 'system.membership';
    expect(previewFrom(plans)).toMatchObject({ draw: 'landing' });
    expect(previewFrom(answer({ version: 'retired' }))).toEqual({ kind: 'failed' });
    expect(previewFrom(null)).toEqual({ kind: 'failed' });
  });

  it('keeps only notes it can trust', () => {
    expect(
      notesOf([
        { id: ID, name: 'Iftar favourites', status: 'draft', shown: true },
        { id: 'x', name: 'Bad id', status: 'draft', shown: true },
        { id: ID, name: '', status: 'paused', shown: false },
        { id: ID, name: 'Odd', status: 'live', shown: false },
        { id: ID, name: 'Eid gifts', status: 'ended', shown: 'yes' },
      ]),
    ).toEqual([
      { id: ID, name: 'Iftar favourites', status: 'draft', shown: true },
      { id: ID, name: 'Eid gifts', status: 'ended', shown: false },
    ]);
    expect(notesOf('nope')).toEqual([]);
  });
});

describe('the preview strip', () => {
  it('says which version this is, that links go to the live site, and what buyers miss', async () => {
    render(
      await PreviewBar({
        version: 'draft',
        notes: [
          { id: ID, name: 'Iftar favourites', status: 'draft', shown: true },
          { id: ID.replace('a2', 'a3'), name: 'Eid gifts', status: 'paused', shown: false },
        ],
      }),
    );
    const strip = screen.getByRole('status', { name: 'Preview' });
    expect(strip.textContent).toContain('Draft: buyers do not see this version yet.');
    expect(strip.textContent).toContain('Links in this preview open the live site.');
    expect(strip.textContent).toContain(
      '1 draft showcase: shown here, but buyers will not see it until it is published.',
    );
    expect(strip.textContent).toContain('Eid gifts (paused): buyers see nothing here.');
    expect(strip.textContent).not.toContain('plans');
    cleanup();
    render(
      await PreviewBar({
        version: 'draft',
        notes: [],
        planNotes: ['draft-program', 'plan-calculator'],
      }),
    );
    expect(screen.getByRole('status').textContent).toContain('These plans are a draft');
    expect(screen.getByRole('status').textContent).toContain('The plan calculator is not shown');
  });

  it('names the sliders buyers do not see, drafts and hidden ones apart', async () => {
    const answer = [
      { id: ID, name: 'Home top', status: 'draft', shown: true },
      { id: ID.replace('a2', 'a3'), name: 'Eid', status: 'empty', shown: false },
      { id: ID.replace('a2', 'a4'), name: 'Old', status: 'ended', shown: false },
      { id: 'x', name: 'Bad id', status: 'paused', shown: false },
    ];
    const sliderNotes = sliderNotesOf(answer);
    expect(sliderNotes).toHaveLength(2);
    render(await PreviewBar({ version: 'draft', notes: [], sliderNotes }));
    const text = screen.getByRole('status', { name: 'Preview' }).textContent;
    expect(text).toContain('1 draft slider: shown here, but buyers will not see it');
    expect(text).toContain('Eid (slider with no slide to show now): buyers see nothing here.');
  });

  it('says how the slider whose editor opened the preview differs from what buyers see', async () => {
    const bar = async (status: string, shown: boolean) => {
      const sliderNotes = sliderNotesOf([{ id: ID, name: 'Home top', status, shown }]);
      render(await PreviewBar({ version: 'published', notes: [], sliderNotes }));
      const text = screen.getByRole('status', { name: 'Preview' }).textContent ?? '';
      cleanup();
      return text;
    };
    const changes = await bar('changes', true);
    expect(changes).toContain('Home top: shown with changes that are not published.');
    expect(changes).toContain('Published page, shown with the slider below');
    expect(changes).not.toContain('what buyers see now');
    expect(changes).not.toContain('draft slider');
    expect(await bar('paused', true)).toContain('Home top: paused, so buyers do not see it.');
    expect(await bar('nothing', false)).toContain('has no slide to show now.');
  });

  it('shows the published version without the draft warning', async () => {
    render(await PreviewBar({ version: 'published', notes: [] }));
    expect(screen.getByRole('status').textContent).toContain('Published: what buyers see now.');
    expect(document.querySelector('.ac-warn')).toBeNull();
  });
});

describe('the spent token in the address', () => {
  it('is taken out of the address once the page is drawn', async () => {
    const { ForgetPreviewToken } = await import('../src/page-preview/forget-token.tsx');
    window.history.replaceState(null, '', `/page-preview?token=${TOKEN}`);
    render(<ForgetPreviewToken />);
    expect(window.location.pathname + window.location.search).toBe('/page-preview');
  });
});
