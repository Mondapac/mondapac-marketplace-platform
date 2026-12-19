// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import { expectToast } from '../../test/toast-spy.ts';
import { brandProblemOf } from './brand-errors.ts';
import { bodyOf, checkForm, EMPTY_FORM, fieldsOf, parseAliases } from './brand-form.ts';
import { BrandsView } from './brands-view.tsx';
import { DuplicatesView } from './duplicates-view.tsx';
import { defaultTarget } from './merge-queue.tsx';
import type { BrandRow, QueueBody, QueueBrand } from './types.ts';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
}));

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const brand = (n: number, over: Partial<BrandRow> = {}): BrandRow => ({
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
      ...row,
      actions: actionsOf(row),
      productCount: 4,
      sellerCount: 2,
      aliasCount: 1,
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
});

function mount(canEdit = true) {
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

  it('shows a dash that screen readers read as "Not set" for an empty origin', async () => {
    serve(lists([brand(1, { originCountry: null })]));
    mount();
    expect((await screen.findByLabelText('Not set')).textContent).toBe('\u2014');
  });

  it('closes the dialog it opened from the Actions menu', async () => {
    serve(lists([brand(1)]));
    mount();
    await screen.findByText('Brand 1');
    await act('Brand 1', 'Open');
    expect(await screen.findByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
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
        items: [{ ...brand(1), actions: [] }],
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

  describe('create and edit', () => {
    it('creates a brand with the typed content', async () => {
      serve({
        ...lists(),
        'POST catalog/admin/brands': ok({ brand: brand(7, { name: 'Cedar Kitchen' }) }),
      });
      mount();
      await screen.findByText('No brands here yet');
      fireEvent.click(screen.getAllByRole('button', { name: 'New brand…' })[0]!);
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Cedar Kitchen ' } });
      fireEvent.change(screen.getByLabelText(/Country of origin/), { target: { value: 'jp' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create brand' }));
      await expectToast('Cedar Kitchen was created.');
      expect(call).toHaveBeenCalledWith(
        'POST',
        'catalog/admin/brands',
        {
          name: 'Cedar Kitchen',
          summary: null,
          originCountry: 'JP',
          logoImageId: null,
          logoAlt: null,
          headerImageId: null,
        },
        'csrf-1',
      );
    });

    it('sends nothing while the form has a mistake', async () => {
      serve(lists());
      mount();
      await screen.findByText('No brands here yet');
      fireEvent.click(screen.getAllByRole('button', { name: 'New brand…' })[0]!);
      fireEvent.click(screen.getByRole('button', { name: 'Create brand' }));
      expect(await screen.findByText('Enter the brand name.')).toBeTruthy();
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'X' } });
      fireEvent.change(screen.getByLabelText(/Logo image ID/), { target: { value: id(5) } });
      fireEvent.click(screen.getByRole('button', { name: 'Create brand' }));
      expect(await screen.findByText('Describe the logo.')).toBeTruthy();
      expect(calls('POST', 'catalog/admin/brands')).toHaveLength(0);
    });

    it('names the live brands a near-duplicate name looks like', async () => {
      serve({
        ...lists(),
        'POST catalog/admin/brands': refuse(409, 'brand.near-duplicate', {
          brands: [{ id: id(1), slug: 'acme', name: 'Acme Foods', status: 'active' }],
        }),
      });
      mount();
      await screen.findByText('No brands here yet');
      fireEvent.click(screen.getAllByRole('button', { name: 'New brand…' })[0]!);
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'ACME foods' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create brand' }));
      expect(await screen.findByText(/very similar name/)).toBeTruthy();
      expect(screen.getByText('Acme Foods')).toBeTruthy();
    });

    it('edits the whole content with the version seen; the address of a live brand is locked', async () => {
      serve({
        ...lists([brand(1, { summary: 'Spices' })]),
        'PUT catalog/admin/brands/': ok({ brand: brand(1, { name: 'Brand One' }) }),
      });
      mount();
      await screen.findByText('Brand 1');
      await act('Brand 1', 'Open');
      expect(screen.getByLabelText('Page address').hasAttribute('disabled')).toBe(true);
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Brand One' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await expectToast('Brand One was saved.');
      expect(call).toHaveBeenCalledWith(
        'PUT',
        `catalog/admin/brands/${id(1)}`,
        {
          name: 'Brand One',
          summary: 'Spices',
          originCountry: 'JP',
          logoImageId: null,
          logoAlt: null,
          headerImageId: null,
          version: 3,
        },
        'csrf-1',
      );
    });

    it('lets the slug of a proposal change', async () => {
      serve({
        ...lists([], [brand(2, { status: 'draft' })]),
        'PUT catalog/admin/brands/': ok({ brand: brand(2) }),
      });
      mount();
      fireEvent.click(await screen.findByRole('button', { name: 'Proposed (1)' }));
      await screen.findByText('Brand 2');
      await act('Brand 2', 'Open');
      const slug = screen.getByLabelText('Page address');
      expect(slug.hasAttribute('disabled')).toBe(false);
      fireEvent.change(slug, { target: { value: 'brand-two' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(calls('PUT', 'catalog/admin/brands/')).toHaveLength(1));
      expect(calls('PUT', 'catalog/admin/brands/')[0]?.[2]).toMatchObject({ slug: 'brand-two' });
    });

    it('offers a reload when the brand changed meanwhile', async () => {
      serve({
        ...lists([brand(1)]),
        'PUT catalog/admin/brands/': refuse(409, 'conflict.stale'),
      });
      mount();
      await screen.findByText('Brand 1');
      await act('Brand 1', 'Open');
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      expect(await screen.findByText(/changed since you opened it/)).toBeTruthy();
      serve(lists([brand(1, { version: 4 })]));
      fireEvent.click(screen.getByRole('button', { name: 'Reload the lists' }));
      expect(await screen.findByText(/changed while you were looking/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    });

    it('has no row action for an archived brand', async () => {
      serve(lists([], [], [brand(3, { status: 'archived', mergedIntoId: id(1) })]));
      mount();
      fireEvent.click(await screen.findByRole('button', { name: 'Archived' }));
      expect(await screen.findByText('Brand 3')).toBeTruthy();
      expect(screen.getByText(/Merged into brand/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Actions for Brand 3' }));
      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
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
        { version: 5 },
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
        { version: 5, reason: 'Same as Brand 1' },
        'csrf-1',
      );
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
      serve({ ...lists([brand(1)]), 'POST catalog/admin/brands/': ok({ brand: brand(1) }) });
      mount();
      await screen.findByText('Brand 1');
      await act('Brand 1', 'Archive…');
      fireEvent.click(screen.getByRole('button', { name: 'Archive brand' }));
      await expectToast('Brand 1 was archived.');
      expect(call).toHaveBeenCalledWith(
        'POST',
        `catalog/admin/brands/${id(1)}/archive`,
        { version: 3 },
        'csrf-1',
      );
    });

    it('sends the optional reason when a live brand is archived', async () => {
      serve({ ...lists([brand(1)]), 'POST catalog/admin/brands/': ok({ brand: brand(1) }) });
      mount();
      await screen.findByText('Brand 1');
      await act('Brand 1', 'Archive…');
      fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Closed down' } });
      fireEvent.click(screen.getByRole('button', { name: 'Archive brand' }));
      await expectToast('Brand 1 was archived.');
      expect(call).toHaveBeenCalledWith(
        'POST',
        `catalog/admin/brands/${id(1)}/archive`,
        { version: 3, reason: 'Closed down' },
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
        'POST catalog/admin/brands/': ok({ brand: brand(1), merged: [], aliasesAdded: [] }),
      });
      mountDuplicates();
      expect(await screen.findByText('“Saffron and Co”')).toBeTruthy();
      expect(screen.getByText('11 products')).toBeTruthy();
      expect(screen.getByLabelText('Merge into')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Merge 2 into Saffron & Co' }));
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText(/3 products move to Saffron & Co/)).toBeTruthy();
      expect(calls('POST', 'catalog/admin/brands/')).toHaveLength(0);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Merge 2 values' }));
      await expectToast(/2 values were merged into Saffron & Co. 3 products moved./);
      expect(call).toHaveBeenCalledWith(
        'POST',
        `catalog/admin/brands/${id(1)}/merge`,
        { sourceBrandIds: [id(2), id(3)] },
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
        'POST catalog/admin/brands/bulk': bulkAnswer(1),
      });
      mount();
      await screen.findByText('Brand 1');
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select Brand 1' }));
      fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive…' }));
      let dialog = await screen.findByRole('dialog');
      fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Closed' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Archive brand' }));
      await waitFor(() =>
        expect(call).toHaveBeenCalledWith(
          'POST',
          'catalog/admin/brands/bulk',
          { action: 'archive', items: [{ id: id(1), version: 3 }], reason: 'Closed' },
          'csrf-1',
        ),
      );
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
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

    it('merges a row into a live brand picked by name, from the row menu', async () => {
      serve({
        ...lists([brand(1), brand(2)]),
        'POST catalog/admin/brands/bulk': bulkAnswer(1),
      });
      mount();
      await screen.findByText('Brand 1');
      await act('Brand 1', 'Merge into…');
      const dialog = await screen.findByRole('dialog');
      const confirm = within(dialog).getByRole<HTMLButtonElement>('button', {
        name: 'Merge brand',
      });
      expect(confirm.disabled).toBe(true);
      const target = await within(dialog).findByRole('option', { name: 'Brand 2' });
      // The brand being merged is not offered as its own target.
      expect(within(dialog).queryByRole('option', { name: 'Brand 1' })).toBeNull();
      fireEvent.change(within(dialog).getByLabelText('Merge into'), {
        target: { value: (target as HTMLOptionElement).value },
      });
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

    it('drops the picked merge target when a new search no longer lists it', async () => {
      serve({ ...lists([brand(1), brand(2)]), 'POST catalog/admin/brands/bulk': bulkAnswer(1) });
      mount();
      await screen.findByText('Brand 1');
      await act('Brand 1', 'Merge into…');
      const dialog = await screen.findByRole('dialog');
      const target = await within(dialog).findByRole('option', { name: 'Brand 2' });
      fireEvent.change(within(dialog).getByLabelText('Merge into'), {
        target: { value: (target as HTMLOptionElement).value },
      });
      expect(
        within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Merge brand' }).disabled,
      ).toBe(false);
      serve({ ...lists([brand(1)]), 'POST catalog/admin/brands/bulk': bulkAnswer(1) });
      fireEvent.change(within(dialog).getByLabelText('Find the brand to keep'), {
        target: { value: 'zzz' },
      });
      await waitFor(() =>
        expect(
          within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Merge brand' }).disabled,
        ).toBe(true),
      );
    });

    it('offers New brand in the empty state to a writer, and not to a reader', async () => {
      serve(lists());
      mount();
      expect(await screen.findByText('No brands here yet')).toBeTruthy();
      expect(screen.getAllByRole('button', { name: 'New brand…' })).toHaveLength(2);
      cleanup();
      serve(lists());
      mount(false);
      expect(await screen.findByText('No brands here yet')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'New brand…' })).toBeNull();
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
    expect(checkForm({ ...EMPTY_FORM, name: 'A', logoAlt: 'x' }, true)).toEqual({
      logoAlt: 'alt-without-logo',
    });
    expect(bodyOf({ ...EMPTY_FORM, name: ' A ', slug: 'a-b' }, false)).not.toHaveProperty('slug');
    expect(parseAliases('a, b\n a ,\n').aliases).toEqual(['a', 'b']);
    expect(parseAliases(Array.from({ length: 25 }, (_, n) => `a${n}`).join(',')).tooMany).toBe(
      true,
    );
  });
});
