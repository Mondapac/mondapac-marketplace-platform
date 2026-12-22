// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { ShowcaseAddToPageDialog } from './showcase-add-to-page.tsx';

// One body for both sides: the API spec parses this same file (test/fixtures).
const placementBody: unknown = JSON.parse(
  readFileSync(join(process.cwd(), '../../test/fixtures/showcase-placement-body.json'), 'utf8'),
);

const call = vi.mocked(callApi);
const SHOWCASE = '0190a000-0000-7000-8000-0000000000a1';
const PAGE = '0190a000-0000-7000-8000-0000000000b2';

const summary = (over: object) => ({
  id: PAGE,
  kind: 'custom',
  systemKey: null,
  slug: 'deals',
  path: '/l/deals',
  templateKey: 'landing',
  title: 'Deals page',
  editLevel: 'full',
  status: 'published',
  hasDraft: false,
  publishedVersionNo: 1,
  publishedAt: null,
  updatedAt: null,
  ...over,
});

const pageDetail = (showcases: number) => ({
  ...summary({}),
  slots: [
    { key: 'main', kind: 'free', modules: ['showcase', 'text'], min: 0, max: 20, width: 'full' },
    { key: 'results', kind: 'fixed', modules: [], min: 0, max: 0, width: 'full' },
  ],
  draft: {
    versionNo: 1,
    placements: {
      main: Array.from({ length: showcases }, (_, index) => ({
        id: `p${index}`,
        module: 'showcase',
        enabled: true,
        config: {},
      })),
    },
    settings: null,
    updatedAt: null,
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  call.mockImplementation((method, path) => {
    if (method === 'GET' && path === 'storefront/admin/pages') {
      return Promise.resolve({
        ok: true,
        status: 200,
        body: {
          pages: [
            summary({}),
            summary({ id: 'x', title: 'Archived page', status: 'archived' }),
            summary({ id: 'y', title: 'Locked page', editLevel: 'locked' }),
          ],
        },
      });
    }
    if (method === 'GET') return Promise.resolve({ ok: true, status: 200, body: pageDetail(0) });
    return Promise.resolve({ ok: true, status: 200, body: pageDetail(1) });
  });
});
afterEach(cleanup);

const mount = (content: 'product' | 'brand' | 'category' = 'product') =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ShowcaseAddToPageDialog
        showcase={{ id: SHOWCASE, name: 'Deals', content }}
        csrfToken="t"
        onClose={vi.fn()}
      />
    </NextIntlClientProvider>,
  );

describe('add to a page', () => {
  it('offers only pages that take a change and adds the showcase to the one slot', async () => {
    mount();
    const select = await screen.findByLabelText<HTMLSelectElement>('Page');
    expect([...select.options].map((option) => option.text)).toEqual([
      'Choose a page',
      'Deals page (/l/deals)',
    ]);
    fireEvent.change(select, { target: { value: PAGE } });
    // The fixed slot is not offered, so the one free slot is chosen already.
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLSelectElement>('Place on the page').value).toBe('main'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await screen.findByText(/Added to the page draft/u);
    const post = call.mock.calls.find((args) => args[0] === 'POST');
    expect(post?.[1]).toBe(`storefront/admin/pages/${PAGE}/slots/main/modules`);
    expect(post?.[2]).toEqual(placementBody);
  });

  it('does not add a showcase that the page draft holds already', async () => {
    call.mockImplementation((method, path) =>
      Promise.resolve(
        method === 'GET' && path === 'storefront/admin/pages'
          ? { ok: true, status: 200, body: { pages: [summary({})] } }
          : {
              ok: true,
              status: 200,
              body: {
                ...pageDetail(0),
                draft: {
                  ...pageDetail(0).draft,
                  placements: {
                    main: [
                      {
                        id: 'q1',
                        module: 'showcase',
                        enabled: true,
                        config: { showcaseId: SHOWCASE },
                      },
                    ],
                  },
                },
              },
            },
      ),
    );
    mount();
    fireEvent.change(await screen.findByLabelText('Page', { exact: true }), {
      target: { value: PAGE },
    });
    expect(await screen.findByText(/on this page already/u)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add' }).disabled).toBe(true);
    expect(call.mock.calls.some((args) => args[0] === 'POST')).toBe(false);
  });

  it('does not add a ninth showcase to a page', async () => {
    call.mockImplementation((method, path) =>
      Promise.resolve(
        method === 'GET' && path === 'storefront/admin/pages'
          ? { ok: true, status: 200, body: { pages: [summary({})] } }
          : { ok: true, status: 200, body: pageDetail(8) },
      ),
    );
    mount();
    fireEvent.change(await screen.findByLabelText('Page'), { target: { value: PAGE } });
    expect(await screen.findByText(/already holds 8 showcases/u)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add' }).disabled).toBe(true);
  });
});

const homeDetail = (strip: number, main: number) => ({
  ...pageDetail(0),
  slots: [
    {
      key: 'categories',
      kind: 'free',
      modules: ['category-circles', 'showcase'],
      min: 0,
      max: 1,
      width: 'full',
    },
    { key: 'main', kind: 'free', modules: ['showcase'], min: 0, max: 2, width: 'full' },
  ],
  draft: {
    ...pageDetail(0).draft,
    placements: {
      categories: Array.from({ length: strip }, (_, i) => ({
        id: `s${i}`,
        module: 'category-circles',
        enabled: true,
        config: {},
      })),
      main: Array.from({ length: main }, (_, i) => ({
        id: `m${i}`,
        module: 'showcase',
        enabled: true,
        config: { showcaseId: `other${i}` },
      })),
    },
  },
});

const serve = (detail: object, post?: unknown) =>
  call.mockImplementation((method, path) =>
    Promise.resolve(
      method === 'GET' && path === 'storefront/admin/pages'
        ? { ok: true, status: 200, body: { pages: [summary({})] } }
        : method === 'GET'
          ? { ok: true, status: 200, body: detail }
          : ((post ?? { ok: true, status: 200, body: detail }) as never),
    ),
  );

const choosePage = async () => {
  const select = await screen.findByLabelText<HTMLSelectElement>('Page');
  fireEvent.change(select, { target: { value: PAGE } });
};

describe('which places are offered', () => {
  it('keeps the category strip for category showcases and picks the main area for products', async () => {
    serve(homeDetail(0, 0));
    mount('product');
    await choosePage();
    const place = await screen.findByLabelText<HTMLSelectElement>('Place on the page');
    expect([...place.options].map((option) => option.value)).toEqual(['', 'main']);
    expect(place.value).toBe('main');
  });

  it('offers the free category strip first to a category showcase', async () => {
    serve(homeDetail(0, 0));
    mount('category');
    await choosePage();
    const place = await screen.findByLabelText<HTMLSelectElement>('Place on the page');
    expect([...place.options].map((option) => option.value)).toEqual(['', 'categories', 'main']);
    expect(place.value).toBe('categories');
  });

  it('hides a full place and says why when none is left', async () => {
    serve(homeDetail(1, 2));
    mount('product');
    await choosePage();
    await screen.findByText(/Every place on this page that takes this showcase is full/u);
    expect(screen.queryByLabelText('Place on the page')).toBeNull();
  });

  it('says that no place takes this kind of showcase', async () => {
    serve({ ...homeDetail(0, 0), slots: [homeDetail(0, 0).slots[0]] });
    mount('product');
    await choosePage();
    await screen.findByText(/No place on this page takes this kind of showcase/u);
  });
});

describe('the reason the API gave', () => {
  const failWith = async (failure: object, text: RegExp) => {
    serve(pageDetail(0), { ok: false, failure });
    mount();
    await choosePage();
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLSelectElement>('Place on the page').value).toBe('main'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await screen.findByText(text);
  };

  it('names a full page', () =>
    failWith({ status: 409, code: 'storefront.page-showcases-full' }, /at most 8/u));
  it('names a full place', () =>
    failWith({ status: 409, code: 'storefront.slot-full' }, /That place is full/u));
  it('names a category-only place', () =>
    failWith(
      {
        status: 422,
        code: 'validation.failed',
        details: { fields: [{ path: 'x', code: 'needs-category-showcase' }] },
      },
      /category showcases only/u,
    ));
  it('names a gone showcase', () =>
    failWith(
      {
        status: 422,
        code: 'validation.failed',
        details: { fields: [{ path: 'x', code: 'archived' }] },
      },
      /archived or no longer exists/u,
    ));
  it('names a change made meanwhile', () =>
    failWith({ status: 409, code: 'storefront.version-conflict' }, /changed meanwhile/u));
  it('names a refusal of rights', () =>
    failWith({ status: 403, code: 'auth.forbidden' }, /not allowed to change pages/u));
});
