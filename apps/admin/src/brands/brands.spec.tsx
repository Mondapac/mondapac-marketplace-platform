// @vitest-environment jsdom
import { toast } from '@mondapac/ui';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import { BRAND_LANGUAGES, BRAND_TEXT_PARTS } from '../../test/brand-fixtures.ts';
import { expectToast } from '../../test/toast-spy.ts';
import { brandProblemOf } from './brand-errors.ts';
import { addAlias, bodyOf, checkForm, EMPTY_FORM, fieldsOf } from './brand-form.ts';
import { BrandsView } from './brands-view.tsx';
import { DuplicatesView } from './duplicates-view.tsx';
import { defaultTarget } from './merge-queue.tsx';
import type { BrandLanguage, BrandRow, QueueBody, QueueBrand } from './types.ts';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
}));

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const brand = (n: number, over: Partial<BrandRow> = {}): BrandRow => ({
  ...BRAND_TEXT_PARTS,
  id: id(n),
  slug: `brand-${n}`,
  name: `Brand ${n}`,
  summary: null,
  originCountry: 'JP',
  logoImageId: null,
  logoAlt: null,
  headerImageId: null,
  status: 'active',
  proposedBySellerId: null,
  approvedBy: id(900),
  mergedIntoId: null,
  createdAt: '2026-10-01T01:00:00.000Z',
  updatedAt: '2026-10-14T01:00:00.000Z',
  version: 3,
  ...over,
});
const queued = (n: number, products: number, over: Partial<BrandRow> = {}): QueueBrand => ({
  ...brand(n, over),
  productCount: products,
  sellerCount: Math.min(products, 2),
});

type Handler = ApiResult<unknown> | ((body: unknown) => ApiResult<unknown>);
const ok = (body: unknown): ApiResult<unknown> => ({ ok: true, status: 200, body });
const refuse = (status: number, code: string, details?: object): ApiResult<unknown> => ({
  ok: false,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});

/** Answers by `METHOD path?status=...`: the longest registered prefix of the call wins. */
function serve(routes: Record<string, Handler>) {
  call.mockImplementation((method, path, body) => {
    const key = `${method} ${path}`;
    const hit = Object.keys(routes)
      .filter((route) => key.startsWith(route))
      .sort((a, b) => b.length - a.length)[0];
    const handler = hit === undefined ? undefined : routes[hit];
    // No saved filters unless a test serves some, and only for this list's own key: a read of
    // any other key is an unexpected call, so a wrong key fails the test.
    if (
      handler === undefined &&
      key === 'GET lists/admin/saved-filters?listKey=admin.catalog.brands'
    ) {
      return Promise.resolve(ok({ items: [], canShare: false }) as never);
    }
    if (handler === undefined) throw new Error(`unexpected call ${key}`);
    return Promise.resolve((typeof handler === 'function' ? handler(body) : handler) as never);
  });
}

const impactOf = (sources: readonly number[], target: number) =>
  ok({
    target: { id: id(target), name: `Brand ${target}`, slug: `brand-${target}`, status: 'active' },
    sources: sources.map((n) => ({
      id: id(n),
      name: `Brand ${n}`,
      slug: `brand-${n}`,
      status: 'active',
      products: 4,
      sellers: 2,
      spellings: [`Brand ${n}`],
      redirect: { from: `brand-${n}`, to: `brand-${target}` },
      refusal: null,
      repeat: false,
      content: { sliders: [], showcases: [] },
    })),
    totals: {
      products: 4 * sources.length,
      sellers: 2,
      spellings: sources.length,
      duplicatesClosed: 0,
      redirects: sources.length,
      content: { sliders: 0, showcases: 0, menuPages: 0 },
    },
    undoDays: 30,
  });
const archiveImpact = (products: number) =>
  ok({ brands: [], totals: { products, sellers: products === 0 ? 0 : 2 } });

const emptyQueue: QueueBody = { groups: [] };
/** What the API names for a row, by status (the caller holds `catalog.brand.edit` or not). */
let granted = true;
const actionsOf = (row: BrandRow): string[] =>
  !granted || row.status === 'archived'
    ? []
    : row.status === 'active'
      ? ['edit', 'merge', 'deactivate']
      : ['edit', 'deactivate'];
const page = (items: BrandRow[]) => () =>
  ok({
    items: items.map((row) => ({
      similar: null,
      ...row,
      actions: actionsOf(row),
      productCount: 4,
      sellerCount: 2,
      aliasCount: 1,
      translations: { done: 1, total: 3 },
      proposedBySellerName: null,
      mergedIntoName: null,
    })),
    total: items.length,
    page: 1,
    pageSize: 25,
    paging: 'pages',
    hasNext: false,
  });
const lists = (active: BrandRow[] = [], draft: BrandRow[] = [], archived: BrandRow[] = []) => ({
  'GET catalog/admin/brands?status=active': page(active),
  'GET catalog/admin/brands?status=draft': page(draft),
  'GET catalog/admin/brands?status=archived': page(archived),
  'GET catalog/admin/brands/merge-queue': ok(emptyQueue),
  'GET catalog/admin/unlinked-brand-names': ok({
    items: [],
    total: 0,
    page: 1,
    pageSize: 1,
    paging: 'prev-next',
    hasNext: false,
    openCount: 7,
    capped: false,
  }),
});

function mount(canEdit = true, languages: readonly BrandLanguage[] | null = BRAND_LANGUAGES) {
  granted = canEdit;
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <BrandsView
        title="Brands"
        canEdit={canEdit}
        csrfToken="csrf-1"
        paging="pages"
        accountId={id(99)}
        marketId="AU"
        zone="Australia/Brisbane"
        storefrontOrigin="https://shop.example"
        languages={languages}
      />
    </NextIntlClientProvider>,
  );
}

function mountDuplicates(canEdit = true) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <DuplicatesView title="Duplicate brands" canEdit={canEdit} csrfToken="csrf-1" />
    </NextIntlClientProvider>,
  );
}

/** Opens the row's Actions menu and picks an item: no row action is a button in the row. */
async function act(name: string, item: string) {
  fireEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}
const calls = (method: string, prefix: string) =>
  call.mock.calls.filter(([m, path]) => m === method && path.startsWith(prefix));

describe('admin brands', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // A desktop: the shared brand picker opens as a dropdown, the header keeps its buttons.
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
  });
  afterEach(cleanup);

  it('lists the active brands with their status and the proposed count on the tab', async () => {
    serve(lists([brand(1, { name: 'Saffron & Co' })], [brand(2, { status: 'draft' })]));
    mount();
    expect(await screen.findByText('Saffron & Co')).toBeTruthy();
    expect(screen.getByText('/brands/brand-1')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Proposed (1)' })).toBeTruthy();
    const first = new URLSearchParams(
      calls('GET', 'catalog/admin/brands?status=active')[0]?.[1].split('?')[1],
    );
    expect(first.get('page')).toBe('1');
    expect(first.get('paging')).toBe('pages');
    expect(first.get('sort')).toBe('name');
    expect(first.get('direction')).toBe('asc');
  });

  it('filters by when it was created, as instants on the list zone, and takes it off again', async () => {
    serve(lists([brand(1, { name: 'Saffron & Co' })], []));
    mount();
    await screen.findByText('Saffron & Co');
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    fireEvent.change(await screen.findByLabelText('Field'), { target: { value: 'created' } });
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'last-7-days' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    const asked = () =>
      calls('GET', 'catalog/admin/brands?').map(
        ([, path]) => new URLSearchParams(path.split('?')[1]),
      );
    await waitFor(() => expect(asked().some((p) => p.has('createdFrom'))).toBe(true));
    const range = asked().find((p) => p.has('createdFrom')) as URLSearchParams;
    expect(range.get('createdFrom')).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(range.get('createdTo')).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(range.has('created')).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: /Remove filter Created is/ }));
    await waitFor(() => expect(asked().at(-1)?.has('createdFrom')).toBe(false));
  });

  it('filters by origin country, shows the chip and takes it off again', async () => {
    serve(lists([brand(1, { name: 'Saffron & Co' })], []));
    mount();
    await screen.findByText('Saffron & Co');
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    fireEvent.change(await screen.findByLabelText('Field'), {
      target: { value: 'originCountry' },
    });
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'NZ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    const asked = () =>
      calls('GET', 'catalog/admin/brands?').map(
        ([, path]) => new URLSearchParams(path.split('?')[1]),
      );
    await waitFor(() => expect(asked().some((p) => p.get('originCountry') === 'NZ')).toBe(true));
    fireEvent.click(await screen.findByRole('button', { name: /Remove filter Origin country is/ }));
    await waitFor(() => expect(asked().at(-1)?.get('originCountry')).toBeNull());
  });

  it('shows each logo in its row, and a grey "No logo" where there is none', async () => {
    serve(lists([brand(1, { logoImageId: id(70) }), brand(2)]));
    mount();
    await screen.findByText('Brand 1');
    const logos = document.querySelectorAll<HTMLImageElement>('img[src*="/l128"]');
    expect([...logos].map((img) => img.getAttribute('src'))).toContain(
      `/api/catalog/admin/brands/images/${id(70)}/l128`,
    );
    expect(screen.getAllByText('No logo').length).toBeGreaterThan(0);
  });

  it('filters with one press on a quick chip, and takes it off with another', async () => {
    serve(lists([brand(1)]));
    mount();
    await screen.findByText('Brand 1');
    const chips = screen.getByRole('group', { name: 'Quick filters' });
    const withoutLogo = within(chips).getByRole('button', { name: 'Without logo' });
    expect(within(chips).getByRole('button', { name: 'No products' })).toBeTruthy();
    expect(within(chips).getByRole('button', { name: 'From sellers' })).toBeTruthy();
    expect(withoutLogo.getAttribute('aria-pressed')).toBe('false');
    // The list's own reads (the Proposed count reads one row with no filter).
    const asked = () =>
      calls('GET', 'catalog/admin/brands?')
        .map(([, path]) => new URLSearchParams(path.split('?')[1]))
        .filter((query) => query.get('pageSize') !== '1');
    fireEvent.click(withoutLogo);
    await waitFor(() => expect(asked().at(-1)?.get('onlyWithoutLogo')).toBe('true'));
    expect(
      within(screen.getByRole('group', { name: 'Quick filters' }))
        .getByRole('button', { name: 'Without logo' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    // The same filter shows as a removable chip, as from the filter panel.
    expect(screen.getByRole('button', { name: /Remove filter Logo is Missing/ })).toBeTruthy();
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Quick filters' })).getByRole('button', {
        name: 'Without logo',
      }),
    );
    await waitFor(() => expect(asked().at(-1)?.get('onlyWithoutLogo')).toBeNull());
  });

  it('keeps the phone header on one row: New, and the other brand pages under ⋯', async () => {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    serve(lists([brand(1)]));
    mount();
    await screen.findByText('Brand 1');
    expect(screen.getByRole('link', { name: 'New' }).getAttribute('href')).toBe(
      '/catalog/brands/new',
    );
    expect(screen.queryByRole('link', { name: /Unlinked names/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More brand pages' }));
    expect(await screen.findByRole('menuitem', { name: /Unlinked names \(7\)/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Duplicates/ })).toBeTruthy();
  });

  it('opens a saved filter as a tab: the Proposed view, an origin country and the sort', async () => {
    serve({
      ...lists([brand(1, { name: 'Saffron & Co' })], [brand(2, { status: 'draft' })]),
      'GET lists/admin/saved-filters?listKey=admin.catalog.brands': ok({
        items: [
          {
            id: id(80),
            listKey: 'admin.catalog.brands',
            name: 'NZ proposals',
            visibility: 'me',
            payload: {
              v: 1,
              filters: { status: 'draft', originCountry: 'NZ' },
              sort: 'name',
              direction: 'desc',
            },
            ownedByMe: true,
            canManage: true,
          },
        ],
        canShare: false,
      }),
    });
    mount();
    await screen.findByText('Saffron & Co');
    fireEvent.click(await screen.findByRole('button', { name: 'NZ proposals' }));
    await waitFor(() => {
      // The tab count reads the list too (without the filters): look at the list's own call.
      const last = calls('GET', 'catalog/admin/brands?')
        .map(([, path]) => new URLSearchParams(path.split('?')[1]))
        .filter((params) => params.get('pageSize') === '25')
        .at(-1);
      expect(last?.get('status')).toBe('draft');
      expect(last?.get('originCountry')).toBe('NZ');
      expect(last?.get('sort')).toBe('name');
      expect(last?.get('direction')).toBe('desc');
    });
  });

  it('shows how many translations are done, and filters by a missing language', async () => {
    serve(lists([brand(1, { name: 'Saffron & Co' })], []));
    mount();
    expect(await screen.findByText('1 of 3')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Translations' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    fireEvent.change(await screen.findByLabelText('Field'), {
      target: { value: 'missingLocale' },
    });
    const value = screen.getByLabelText<HTMLSelectElement>('Value');
    // Every language of the settings; a turned-off one is last and says so.
    const names = [...value.options].map((option) => option.textContent);
    expect(names.slice(-5)).toEqual([
      'English',
      'Persian',
      'Arabic',
      'Turkish',
      'French (turned off)',
    ]);
    fireEvent.change(value, { target: { value: 'fa' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(
        calls('GET', 'catalog/admin/brands?status=active')
          .map(([, path]) => new URLSearchParams(path.split('?')[1]))
          .at(-1)
          ?.get('missingLocale'),
      ).toBe('fa'),
    );
  });

  it('asks for the languages again when the page has none, and has no such filter meanwhile', async () => {
    serve({
      ...lists([brand(1, { name: 'Saffron & Co' })], []),
      'GET catalog/admin/brands/languages': refuse(503, 'brand.languages-unavailable'),
    });
    mount(true, null);
    expect(await screen.findByText('Saffron & Co')).toBeTruthy();
    expect(calls('GET', 'catalog/admin/brands/languages')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    const field = await screen.findByLabelText<HTMLSelectElement>('Field');
    const names = [...field.options].map((option) => option.textContent);
    expect(names).toContain('Origin country');
    expect(names).not.toContain('Missing text in');
  });

  it('shows a dash that screen readers read as "Not set" for an empty origin', async () => {
    serve(lists([brand(1, { originCountry: null })]));
    mount();
    expect((await screen.findByLabelText('Not set')).textContent).toBe('\u2014');
  });

  it('shows brand text as plain text', async () => {
    serve(lists([brand(1, { name: '<b>Bold</b>' })]));
    mount();
    expect(await screen.findByText('<b>Bold</b>')).toBeTruthy();
  });

  it('says so when there is no brand, and when a search finds none', async () => {
    serve(lists());
    mount();
    expect(await screen.findByText('No brands here yet')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search brands' }), {
      target: { value: 'zzz' },
    });
    await waitFor(() =>
      expect(calls('GET', 'catalog/admin/brands?status=active').at(-1)?.[1]).toContain('q=zzz'),
    );
    expect(await screen.findByText('No brands match')).toBeTruthy();
  });

  it('shows a load error with a retry', async () => {
    serve({
      ...lists(),
      'GET catalog/admin/brands?status=active': refuse(503, 'access.unavailable'),
    });
    mount();
    expect(await screen.findByText(/could not be loaded/)).toBeTruthy();
    serve(lists([brand(1)]));
    fireEvent.click(screen.getAllByRole('button', { name: 'Try again' })[0]!);
    expect(await screen.findByText('Brand 1')).toBeTruthy();
  });

  it('moves to the next page with the page buttons', async () => {
    serve({
      ...lists(),
      'GET catalog/admin/brands?status=active': ok({
        items: [{ ...brand(1), actions: [], translations: { done: 0, total: 0 } }],
        total: 40,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: true,
      }),
    });
    mount();
    await screen.findByText('Brand 1');
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    await waitFor(() =>
      expect(
        calls('GET', 'catalog/admin/brands?status=active').some(([, path]) =>
          path.includes('page=2'),
        ),
      ).toBe(true),
    );
  });

  describe('without catalog.brand.edit', () => {
    it('reads the lists and offers no button that changes anything', async () => {
      serve(lists([brand(1)], [brand(2, { status: 'draft' })]));
      mount(false);
      expect(await screen.findByText('Brand 1')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'New brand…' })).toBeNull();
      fireEvent.click(await screen.findByRole('button', { name: 'Actions for Brand 1' }));
      // A reader may look at the products and the page; nothing writes.
      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'Open',
        'View on site',
        'View products',
      ]);
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
      fireEvent.click(screen.getByRole('button', { name: 'Proposed (1)' }));
      expect(await screen.findByText('Brand 2')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
      expect(screen.queryByRole('menuitem', { name: 'Approve…' })).toBeNull();
    });

    it('shows the merge queue as read-only', async () => {
      serve({
        ...lists(),
        'GET catalog/admin/brands/merge-queue': ok({
          groups: [{ groupKey: 'acme', brands: [queued(1, 3), queued(2, 1)] }],
        }),
      });
      mountDuplicates(false);
      expect(
        await screen.findByText('Your role can read this list but not merge brands.'),
      ).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Merge/ })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Not the same' })).toBeNull();
    });
  });

  describe('the brand page links (brands v2 phase 2)', () => {
    it('opens New brand and each brand on a page of its own', async () => {
      serve(lists([brand(1)]));
      mount();
      await screen.findByText('Brand 1');
      expect(screen.getByRole('link', { name: 'New brand…' }).getAttribute('href')).toBe(
        '/catalog/brands/new',
      );
      expect(screen.getByRole('link', { name: /^Brand 1/ }).getAttribute('href')).toBe(
        `/catalog/brands/${id(1)}`,
      );
    });

    it('keeps Open and View products for an archived brand', async () => {
      serve(lists([], [], [brand(3, { status: 'archived', mergedIntoId: id(1) })]));
      mount();
      fireEvent.click(await screen.findByRole('button', { name: 'Archived' }));
      expect(await screen.findByText('Brand 3')).toBeTruthy();
      expect(screen.getByText(/Merged into brand/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Actions for Brand 3' }));
      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'Open',
        'View products',
      ]);
    });
  });

  it('exports the current view from the Bulk action menu', async () => {
    serve(lists([brand(1, { name: 'Saffron & Co' })], []));
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response('x', {
          status: 200,
          headers: { 'content-disposition': 'attachment; filename="brands-2026-11-19.csv"' },
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });
    mount();
    const row = (await screen.findByText('Saffron & Co')).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Export…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export brands' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const url = String((fetchMock.mock.calls as unknown as string[][])[0]?.[0]);
    expect(url.startsWith('/api/catalog/admin/brands/export?')).toBe(true);
    expect(url).toContain('status=active');
    expect(url).toContain('format=csv');
    // Similar is a column of the Proposed view.
    expect(url).not.toContain('columns');
    vi.unstubAllGlobals();
  });

  describe('seller proposals', () => {
    const proposal = brand(2, { status: 'draft', proposedBySellerId: id(77), version: 5 });

    it('approves after a confirmation, with the version seen', async () => {
      serve({
        ...lists([], [proposal]),
        'POST catalog/admin/brands/': ok({ brand: { ...proposal, status: 'active' } }),
      });
      mount();
      fireEvent.click(await screen.findByRole('button', { name: 'Proposed (1)' }));
      expect(await screen.findByText('Brand 2')).toBeTruthy();
      expect(screen.getByRole('link', { name: 'seller 00000077' }).getAttribute('href')).toBe(
        `/sellers/${id(77)}`,
      );
      await act('Brand 2', 'Approve…');
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('Approve Brand 2?')).toBeTruthy();
      expect(calls('POST', 'catalog/admin/brands/')).toHaveLength(0);
      // The safe choice has focus when the dialog opens.
      expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Approve brand' }));
      await expectToast('Brand 2 is approved and live.');
      expect(call).toHaveBeenCalledWith(
        'POST',
        `catalog/admin/brands/${id(2)}/approve`,
        { version: 5 },
        'csrf-1',
      );
    });

    it('turns a proposal down through the archive route', async () => {
      serve({ ...lists([], [proposal]), 'POST catalog/admin/brands/': ok({ brand: proposal }) });
      mount();
      fireEvent.click(await screen.findByRole('button', { name: 'Proposed (1)' }));
      await screen.findByText('Brand 2');
      await act('Brand 2', 'Turn down…');
      fireEvent.click(screen.getByRole('button', { name: 'Turn down proposal' }));
      await expectToast('The proposal Brand 2 was turned down.');
      expect(call).toHaveBeenCalledWith(
        'POST',
        `catalog/admin/brands/${id(2)}/archive`,
        { version: 5, products: 'unlink' },
        'csrf-1',
      );
    });

    it('sends the optional reason when a proposal is turned down', async () => {
      serve({ ...lists([], [proposal]), 'POST catalog/admin/brands/': ok({ brand: proposal }) });
      mount();
      fireEvent.click(await screen.findByRole('button', { name: 'Proposed (1)' }));
      await screen.findByText('Brand 2');
      await act('Brand 2', 'Turn down…');
      fireEvent.change(screen.getByLabelText(/Reason/), {
        target: { value: '  Same as Brand 1 \n' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Turn down proposal' }));
      await expectToast('The proposal Brand 2 was turned down.');
      expect(call).toHaveBeenCalledWith(
        'POST',
        `catalog/admin/brands/${id(2)}/archive`,
        { version: 5, products: 'unlink', reason: 'Same as Brand 1' },
        'csrf-1',
      );
    });

    it('fills the reason from the ready ones, keeps what was typed, and sends it', async () => {
      const already =
        'This brand is already in the brand list, perhaps with a slightly different spelling.';
      serve({ ...lists([], [proposal]), 'POST catalog/admin/brands/': ok({ brand: proposal }) });
      mount();
      fireEvent.click(await screen.findByRole('button', { name: 'Proposed (1)' }));
      await screen.findByText('Brand 2');
      await act('Brand 2', 'Turn down…');
      const field = screen.getByLabelText<HTMLInputElement>(/^Reason/);
      expect(screen.getByText(/The seller reads it in the email/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Not a brand name' }));
      expect(field.value).toMatch(/^It looks like a product name/);
      fireEvent.change(field, { target: { value: `${field.value} See Brand 1.` } });
      const listed = screen.getByRole('button', { name: 'Already listed' });
      fireEvent.click(listed);
      expect(field.value).toBe(`${already} See Brand 1.`);
      expect(listed.getAttribute('aria-pressed')).toBe('true');
      fireEvent.click(listed);
      expect(field.value).toBe('See Brand 1.');
      fireEvent.click(listed);
      fireEvent.click(screen.getByRole('button', { name: 'Turn down proposal' }));
      await expectToast('The proposal Brand 2 was turned down.');
      expect(call).toHaveBeenCalledWith(
        'POST',
        `catalog/admin/brands/${id(2)}/archive`,
        { version: 5, products: 'unlink', reason: `${already} See Brand 1.` },
        'csrf-1',
      );
    });

    it('has the Similar column on Proposed only: the nearest brand and how many more', async () => {
      const row = (n: number, similar: object | null) =>
        ({ ...brand(n, { status: 'draft' }), similar }) as unknown as BrandRow;
      serve(
        lists(
          [brand(1)],
          [
            row(2, { id: id(8), name: 'Fuji Foods', others: 1 }),
            row(3, { id: id(9), name: 'Zaytoon', others: 0 }),
            row(4, null),
          ],
        ),
      );
      mount();
      await screen.findByText('Brand 1');
      expect(screen.queryByRole('columnheader', { name: 'Similar' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Proposed (3)' }));
      const link = await screen.findByRole('link', { name: 'Fuji Foods' });
      expect(link.getAttribute('href')).toBe(`/catalog/brands/${id(8)}`);
      expect(link.parentElement?.textContent).toBe('Fuji Foods +1and 1 more');
      expect(screen.getByRole('link', { name: 'Zaytoon' }).parentElement?.textContent).toBe(
        'Zaytoon',
      );
      expect(screen.getByLabelText('No similar brand').textContent).toBe('—');
      expect(screen.getByRole('columnheader', { name: 'Similar' })).toBeTruthy();
    });

    it('exports the Similar column, and says when there are too many proposals for it', async () => {
      serve(lists([], [proposal]));
      const fetchMock = vi.fn(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({ code: 'batch.too-large', details: { max: 200, total: 231 } }),
            { status: 413 },
          ),
        ),
      );
      vi.stubGlobal('fetch', fetchMock);
      const told = vi.spyOn(toast, 'promise');
      mount();
      fireEvent.click(await screen.findByRole('button', { name: 'Proposed (1)' }));
      const row = (await screen.findByText('Brand 2')).closest('tr') as HTMLElement;
      fireEvent.click(within(row).getByRole('checkbox'));
      fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Export…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Export brands' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      const url = String((fetchMock.mock.calls as unknown as string[][])[0]?.[0]);
      expect(url).toContain('columns=similar');
      const work = told.mock.calls[0]?.[0];
      await expect(work).rejects.toThrow(
        'The file was not made: 231 proposals match, and the Similar column can be exported for at most 200 at a time.',
      );
      vi.unstubAllGlobals();
    });

    it('explains a proposal that is no longer a draft', async () => {
      serve({
        ...lists([], [proposal]),
        'POST catalog/admin/brands/': refuse(409, 'brand.not-draft'),
      });
      mount();
      fireEvent.click(await screen.findByRole('button', { name: 'Proposed (1)' }));
      await screen.findByText('Brand 2');
      await act('Brand 2', 'Approve…');
      fireEvent.click(screen.getByRole('button', { name: 'Approve brand' }));
      expect(await screen.findByText(/changed since you opened it/)).toBeTruthy();
    });

    it('archives a live brand after a confirmation', async () => {
      serve({
        ...lists([brand(1)]),
        'GET catalog/admin/brands/archive-impact': archiveImpact(0),
        'POST catalog/admin/brands/bulk': ok({
          action: 'archive',
          counts: { done: 1, skipped: 0, failed: 0 },
          results: [],
        }),
      });
      mount();
      await screen.findByText('Brand 1');
      await act('Brand 1', 'Archive…');
      await screen.findByText(/It has no products in this Market/);
      fireEvent.click(screen.getByRole('button', { name: 'Archive brand' }));
      await expectToast('Brand 1 was archived.');
      expect(call).toHaveBeenCalledWith(
        'POST',
        'catalog/admin/brands/bulk',
        { action: 'archive', items: [{ id: id(1), version: 3 }] },
        'csrf-1',
      );
    });

    it('sends the optional reason when a live brand is archived', async () => {
      serve({
        ...lists([brand(1)]),
        'GET catalog/admin/brands/archive-impact': archiveImpact(0),
        'POST catalog/admin/brands/bulk': ok({
          action: 'archive',
          counts: { done: 1, skipped: 0, failed: 0 },
          results: [],
        }),
      });
      mount();
      await screen.findByText('Brand 1');
      await act('Brand 1', 'Archive…');
      fireEvent.change(await screen.findByLabelText(/Reason/), {
        target: { value: 'Closed down' },
      });
      await screen.findByText(/It has no products in this Market/);
      fireEvent.click(screen.getByRole('button', { name: 'Archive brand' }));
      await expectToast('Brand 1 was archived.');
      expect(call).toHaveBeenCalledWith(
        'POST',
        'catalog/admin/brands/bulk',
        { action: 'archive', items: [{ id: id(1), version: 3 }], reason: 'Closed down' },
        'csrf-1',
      );
    });
  });

  describe('merge queue', () => {
    const group = {
      groupKey: 'saffron-co',
      brands: [
        queued(1, 11, { name: 'Saffron & Co' }),
        queued(2, 2, { name: 'Saffron and Co' }),
        queued(3, 1, { name: 'SAFFRON & CO.', status: 'draft' }),
      ],
    };
    const withQueue = (extra: Record<string, Handler> = {}) =>
      serve({
        ...lists([brand(1)]),
        'GET catalog/admin/brands/merge-queue': ok({ groups: [group] }),
        // The shared brand picker names its pick by id.
        'GET catalog/admin/brands?ids=': page([brand(1, { name: 'Saffron & Co' })]),
        ...extra,
      });

    it('picks the live brand with the most products as the default target', () => {
      expect(defaultTarget(group)).toBe(id(1));
      expect(defaultTarget({ groupKey: 'x', brands: [queued(3, 5, { status: 'draft' })] })).toBe(
        '',
      );
    });

    it('lists a group and merges the other values after a confirmation', async () => {
      withQueue({
        [`GET catalog/admin/brands/${id(1)}/merge-impact`]: impactOf([2, 3], 1),
        'POST catalog/admin/brands/bulk': ok({
          action: 'merge',
          counts: { done: 2, skipped: 0, failed: 0 },
          results: [],
          mergeIds: [id(801), id(802)],
          productsMoved: 3,
        }),
      });
      mountDuplicates();
      expect(await screen.findByText('Saffron and Co', { selector: 'bdi' })).toBeTruthy();
      expect(screen.getByText('11 products')).toBeTruthy();
      // Phase 3: each line has the brand's logo or monogram, a link to its page and its sellers.
      expect(screen.getByRole('link', { name: '“Saffron & Co”' }).getAttribute('href')).toBe(
        `/catalog/brands/${id(1)}`,
      );
      expect(screen.getAllByText('2 sellers').length).toBeGreaterThan(0);
      expect(screen.getByText('1 seller')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Merge…' }));
      const dialog = screen.getByRole('dialog');
      // The shared brand picker holds the likeliest brand to keep; the others are merged into it.
      await waitFor(() =>
        expect(
          within(dialog).getByRole('combobox', { name: 'Brand to keep' }).textContent,
        ).toContain('Saffron & Co'),
      );
      const impact = await within(dialog).findByRole('region', { name: 'What happens' });
      expect(impact.textContent).toContain('8 products from 2 sellers in this Market move');
      expect(calls('POST', 'catalog/admin/brands/')).toHaveLength(0);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Merge 2 brands' }));
      await expectToast('2 brands merged into Brand 1 · 3 products moved');
      expect(call).toHaveBeenCalledWith(
        'POST',
        'catalog/admin/brands/bulk',
        {
          action: 'merge',
          items: [
            { id: id(2), version: 3 },
            { id: id(3), version: 3 },
          ],
          targetBrandId: id(1),
        },
        'csrf-1',
      );
    });

    it('keeps the brands apart with "Not the same"', async () => {
      withQueue({ 'POST catalog/admin/brands/merge-queue/dismiss': ok({ resolved: 3 }) });
      mountDuplicates();
      fireEvent.click(await screen.findByRole('button', { name: 'Not the same' }));
      await expectToast('These brands will stay apart.');
      expect(call).toHaveBeenCalledWith(
        'POST',
        'catalog/admin/brands/merge-queue/dismiss',
        { groupKey: 'saffron-co' },
        'csrf-1',
      );
    });

    it('says so when nothing looks like a duplicate', async () => {
      serve(lists());
      mountDuplicates();
      expect(await screen.findByText(/No possible duplicates/)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Back to brands' }).getAttribute('href')).toBe(
        '/catalog/brands',
      );
    });
  });

  describe('brands v2, phase 1', () => {
    const bulkAnswer = (done: number) =>
      ok({
        action: 'x',
        counts: { done, skipped: 0, failed: 0 },
        results: [],
      });
    const askedParams = () =>
      calls('GET', 'catalog/admin/brands?').map(
        ([, path]) => new URLSearchParams(path.split('?')[1]),
      );

    it('shows the counts, the country name and the link to the products of a brand', async () => {
      serve(lists([brand(1, { name: 'Saffron & Co', originCountry: 'NZ' })]));
      mount();
      await screen.findByText('Saffron & Co');
      expect(screen.getAllByText('New Zealand').length).toBeGreaterThan(0);
      const link = screen.getByRole('link', { name: '4' });
      expect(link.getAttribute('href')).toBe(
        `/catalog/products?brandId=${id(1)}&brandName=${encodeURIComponent('Saffron & Co')}`,
      );
      expect(screen.getAllByText('Products').length).toBeGreaterThan(0);
    });

    it('has one view row with All, which asks for no status, and the Duplicates button', async () => {
      serve({
        ...lists([brand(1)]),
        'GET catalog/admin/brands/merge-queue': ok({
          groups: [{ groupKey: 'a', brands: [queued(1, 1), queued(2, 1)] }],
        }),
        'GET catalog/admin/brands?page=1': page([brand(1), brand(2, { status: 'draft' })]),
      });
      mount();
      await screen.findByText('Brand 1');
      expect(screen.queryByRole('button', { name: /^Brands$/ })).toBeNull();
      const duplicates = await screen.findByRole('link', { name: 'Duplicates (1)' });
      expect(duplicates.getAttribute('href')).toBe('/catalog/brands/duplicates');
      const unlinked = await screen.findByRole('link', { name: 'Unlinked names (7)' });
      expect(unlinked.getAttribute('href')).toBe('/catalog/brands/unlinked');
      fireEvent.click(screen.getByRole('button', { name: 'All' }));
      await waitFor(() => expect(askedParams().some((p) => !p.has('status'))).toBe(true));
    });

    it('filters by no logo, no published products and proposed by a seller, and sorts by products', async () => {
      serve(lists([brand(1)]));
      mount();
      await screen.findByText('Brand 1');
      for (const [field, name] of [
        ['onlyWithoutLogo', 'Logo'],
        ['onlyWithoutProducts', 'Products'],
        ['onlyProposedBySellers', 'Proposed by'],
      ] as const) {
        fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
        fireEvent.change(await screen.findByLabelText('Field'), { target: { value: field } });
        fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'true' } });
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
        await waitFor(() => expect(askedParams().some((p) => p.get(field) === 'true')).toBe(true));
        fireEvent.click(
          await screen.findByRole('button', { name: new RegExp(`Remove filter ${name} is`) }),
        );
        await waitFor(() => expect(askedParams().at(-1)?.has(field)).toBe(false));
      }
      fireEvent.click(screen.getByRole('button', { name: 'Sort' }));
      const panel = await screen.findByRole('dialog', { name: 'Sort' });
      fireEvent.click(within(panel).getByRole('radio', { name: 'Products' }));
      await waitFor(() => expect(askedParams().at(-1)?.get('sort')).toBe('products'));
    });

    it('approves the ticked proposals in bulk and tells the counts', async () => {
      serve({
        ...lists([], [brand(2, { status: 'draft' }), brand(3, { status: 'draft' })]),
        'POST catalog/admin/brands/bulk': bulkAnswer(2),
      });
      mount();
      fireEvent.click(await screen.findByRole('button', { name: 'Proposed (2)' }));
      await screen.findByText('Brand 2');
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select all on this page' }));
      fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Approve…' }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Approve 2 brands' }));
      await waitFor(() =>
        expect(call).toHaveBeenCalledWith(
          'POST',
          'catalog/admin/brands/bulk',
          {
            action: 'approve',
            items: [
              { id: id(2), version: 3 },
              { id: id(3), version: 3 },
            ],
          },
          'csrf-1',
        ),
      );
      expect(await within(dialog).findByText(/2 rows decided/)).toBeTruthy();
    });

    it('archives in bulk with a reason, and sets the origin country', async () => {
      serve({
        ...lists([brand(1), brand(2)]),
        'GET catalog/admin/brands/archive-impact': archiveImpact(14),
        'POST catalog/admin/brands/bulk': bulkAnswer(1),
      });
      mount();
      await screen.findByText('Brand 1');
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select Brand 1' }));
      fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive…' }));
      let dialog = await screen.findByRole('dialog');
      fireEvent.click(await within(dialog).findByRole('radio', { name: /Leave them/ }));
      fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Closed' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Archive brand' }));
      await waitFor(() =>
        expect(call).toHaveBeenCalledWith(
          'POST',
          'catalog/admin/brands/bulk',
          {
            action: 'archive',
            items: [{ id: id(1), version: 3 }],
            products: 'unlink',
            reason: 'Closed',
          },
          'csrf-1',
        ),
      );
      await expectToast('Brand 1 was archived.');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Brand 2' }));
      fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Set origin country…' }));
      dialog = await screen.findByRole('dialog');
      // Nothing is chosen at first, so a quick click cannot clear the origin.
      expect(
        within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Set origin' }).disabled,
      ).toBe(true);
      fireEvent.change(within(dialog).getByLabelText('Origin country'), {
        target: { value: 'NZ' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Set origin' }));
      await waitFor(() =>
        expect(call).toHaveBeenCalledWith(
          'POST',
          'catalog/admin/brands/bulk',
          { action: 'set-origin', items: [{ id: id(2), version: 3 }], originCountry: 'NZ' },
          'csrf-1',
        ),
      );
    });

    it('merges a row into a live brand picked with the shared brand picker, from the row menu', async () => {
      serve({
        ...lists([brand(1), brand(2)]),
        [`GET catalog/admin/brands/${id(2)}/merge-impact`]: impactOf([1], 2),
        'POST catalog/admin/brands/bulk': bulkAnswer(1),
      });
      mount();
      await screen.findByText('Brand 1');
      await act('Brand 1', 'Merge into…');
      const dialog = await screen.findByRole('dialog');
      // One row's own menu: nothing was ticked.
      expect(within(dialog).queryByText(/ticked on this page/)).toBeNull();
      const confirm = within(dialog).getByRole<HTMLButtonElement>('button', {
        name: 'Merge brand',
      });
      expect(confirm.disabled).toBe(true);
      fireEvent.click(within(dialog).getByRole('combobox', { name: 'Brand to keep' }));
      const target = await screen.findByRole('option', { name: /Brand 2/ });
      // The brand being merged is not offered as its own target.
      expect(screen.queryByRole('option', { name: /Brand 1/ })).toBeNull();
      expect(calls('GET', 'catalog/admin/brands?status=active&pageSize=20').length).toBeGreaterThan(
        0,
      );
      fireEvent.click(target);
      await waitFor(() => expect(confirm.disabled).toBe(false));
      fireEvent.click(confirm);
      await waitFor(() =>
        expect(call).toHaveBeenCalledWith(
          'POST',
          'catalog/admin/brands/bulk',
          { action: 'merge', items: [{ id: id(1), version: 3 }], targetBrandId: id(2) },
          'csrf-1',
        ),
      );
    });

    it('takes the merge target off again with Clear', async () => {
      serve({
        ...lists([brand(1), brand(2)]),
        [`GET catalog/admin/brands/${id(2)}/merge-impact`]: impactOf([1], 2),
      });
      mount();
      await screen.findByText('Brand 1');
      await act('Brand 1', 'Merge into…');
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('combobox', { name: 'Brand to keep' }));
      fireEvent.click(await screen.findByRole('option', { name: /Brand 2/ }));
      const confirm = within(dialog).getByRole<HTMLButtonElement>('button', {
        name: 'Merge brand',
      });
      await waitFor(() => expect(confirm.disabled).toBe(false));
      fireEvent.click(within(dialog).getByRole('combobox', { name: 'Brand to keep' }));
      fireEvent.click(await screen.findByRole('option', { name: 'Clear' }));
      await waitFor(() => expect(confirm.disabled).toBe(true));
    });

    it('offers New brand in the empty state to a writer, and not to a reader', async () => {
      serve(lists());
      mount();
      expect(await screen.findByText('No brands here yet')).toBeTruthy();
      expect(screen.getAllByRole('link', { name: 'New brand…' })).toHaveLength(2);
      cleanup();
      serve(lists());
      mount(false);
      expect(await screen.findByText('No brands here yet')).toBeTruthy();
      expect(screen.queryByRole('link', { name: 'New brand…' })).toBeNull();
    });

    it('names the proposing store and the brand it was merged into', async () => {
      serve({
        ...lists(),
        'GET catalog/admin/brands?status=draft': () =>
          ok({
            items: [
              {
                ...brand(2, { status: 'draft', proposedBySellerId: id(50) }),
                actions: [],
                productCount: 0,
                sellerCount: 0,
                aliasCount: 0,
                translations: { done: 0, total: 0 },
                similar: null,
                proposedBySellerName: 'Mira Foods',
                mergedIntoName: null,
              },
            ],
            total: 1,
            page: 1,
            pageSize: 25,
            paging: 'pages',
            hasNext: false,
          }),
      });
      mount();
      fireEvent.click(await screen.findByRole('button', { name: /Proposed/ }));
      expect(await screen.findByText('Mira Foods')).toBeTruthy();
    });
  });

  it('maps refusals to message keys', () => {
    expect(brandProblemOf({ status: 409, code: 'conflict.stale' })).toMatchObject({
      key: 'brands.error.stale',
      reload: true,
    });
    expect(brandProblemOf({ status: 422, code: 'brand.merge-into-itself' }).key).toBe(
      'brands.error.into-itself',
    );
    expect(brandProblemOf({ status: 0, code: 'network' }).key).toBe('brands.error.unavailable');
    expect(brandProblemOf({ status: 418, code: 'x' }).key).toBe('brands.error.unknown');
    expect(
      brandProblemOf({
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'name', code: 'required' }] },
      }).fields,
    ).toEqual(['name']);
    // A word that is not allowed says so on its field (unified blocked words phase 4).
    const blocked = brandProblemOf({
      status: 400,
      code: 'validation.failed',
      details: { fields: [{ path: 'summary', code: 'blocked-term' }] },
    });
    expect(fieldsOf(blocked.fields, blocked.blockedFields)).toEqual({ summary: 'blocked-term' });
  });

  it('checks the form and builds the body', () => {
    expect(checkForm(EMPTY_FORM, true)).toEqual({ name: 'name-required' });
    expect(checkForm({ ...EMPTY_FORM, name: 'A', slug: 'Bad Slug' }, true)).toEqual({
      slug: 'slug-format',
    });
    expect(checkForm({ ...EMPTY_FORM, name: 'A', slug: 'Bad Slug' }, false)).toEqual({});
    const logo = { imageId: id(5), width: 256, height: 128 };
    expect(checkForm({ ...EMPTY_FORM, name: 'A', logo }, true)).toEqual({
      logoAlt: 'alt-required',
    });
    expect(bodyOf({ ...EMPTY_FORM, name: ' A ', slug: 'a-b' }, false)).not.toHaveProperty('slug');
    // Without a logo the alt text is not sent.
    expect(bodyOf({ ...EMPTY_FORM, name: 'A', logoAlt: 'Old' }, false)).toMatchObject({
      logoImageId: null,
      logoAlt: null,
    });
    expect(addAlias(['Acme'], '  ACME ', 'Acme Foods')).toEqual({ ok: false, error: 'duplicate' });
    expect(addAlias([], 'acme foods', 'Acme Foods')).toEqual({ ok: false, error: 'same-as-name' });
    expect(addAlias([], '  Acme   Co ', 'Acme Foods')).toEqual({ ok: true, list: ['Acme Co'] });
    expect(addAlias([], '123', 'Acme')).toEqual({ ok: false, error: 'no-letters' });
    const full = Array.from({ length: 20 }, (_, n) => `a${n}`);
    expect(addAlias(full, 'b', 'Acme')).toEqual({ ok: false, error: 'limit' });
  });
});
