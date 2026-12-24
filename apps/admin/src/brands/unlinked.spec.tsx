// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import { callApi, type ApiResult } from '../api/client.ts';
import { expectToast } from '../../test/toast-spy.ts';
import { newBrandFromName, type UnlinkedNameRow } from './types.ts';
import { UnlinkedView } from './unlinked-view.tsx';

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const ok = (body: unknown): ApiResult<unknown> => ({ ok: true, status: 200, body });
const refuse = (status: number, code: string): ApiResult<unknown> => ({
  ok: false,
  failure: { status, code },
});

let granted = true;
const row = (over: Partial<UnlinkedNameRow> = {}): UnlinkedNameRow => {
  const ignored = over.ignoredAt !== undefined && over.ignoredAt !== null;
  return {
    nameKey: 'nestleco',
    name: 'nestle co',
    spellings: [
      { text: 'nestle co', productCount: 4 },
      { text: 'Nestle Co.', productCount: 2 },
    ],
    spellingCount: 2,
    productCount: 6,
    sellerCount: 2,
    ignoredAt: null,
    closestBrand: { id: id(1), name: 'Nestlé', slug: 'nestle', logoImageId: null },
    actions: granted ? ['link', ignored ? 'unignore' : 'ignore'] : [],
    ...over,
  };
};
const listOf = (items: UnlinkedNameRow[]) =>
  ok({
    items,
    total: items.length,
    page: 1,
    pageSize: 25,
    paging: 'pages',
    hasNext: false,
    openCount: items.length,
    capped: false,
  });

type Handler = ApiResult<unknown> | ((body: unknown) => ApiResult<unknown>);
/** Answers by `METHOD path`: the longest registered prefix of the call wins. */
function serve(routes: Record<string, Handler>) {
  call.mockImplementation((method, path, body) => {
    const key = `${method} ${path}`;
    const hit = Object.keys(routes)
      .filter((route) => key.startsWith(route))
      .sort((a, b) => b.length - a.length)[0];
    const handler = hit === undefined ? undefined : routes[hit];
    if (
      handler === undefined &&
      key === 'GET lists/admin/saved-filters?listKey=admin.catalog.unlinked-brand-names'
    ) {
      return Promise.resolve(ok({ items: [], canShare: false }) as never);
    }
    if (handler === undefined) throw new Error(`unexpected call ${key}`);
    return Promise.resolve((typeof handler === 'function' ? handler(body) : handler) as never);
  });
}
const calls = (method: string, prefix: string) =>
  call.mock.calls.filter(([m, path]) => m === method && path.startsWith(prefix));

function mount(canEdit = true) {
  granted = canEdit;
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <UnlinkedView
        title="Unlinked brand names"
        canEdit={canEdit}
        csrfToken="csrf-1"
        paging="pages"
        accountId={id(99)}
        marketId="AU"
      />
    </NextIntlClientProvider>,
  );
}

async function act(name: string, item: string) {
  fireEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}

describe('admin Unlinked brand names (brands v2 phase 3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    granted = true;
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
  });
  afterEach(cleanup);

  it('lists the open names by products, with the other spellings and the closest brand', async () => {
    granted = true;
    serve({ 'GET catalog/admin/unlinked-brand-names': listOf([row()]) });
    mount();
    expect(await screen.findByText('nestle co')).toBeTruthy();
    expect(screen.getByText('Also typed as Nestle Co.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Nestlé' }).getAttribute('href')).toBe(
      `/catalog/brands/${id(1)}`,
    );
    expect(screen.getByRole('button', { name: 'Link to Nestlé' })).toBeTruthy();
    const first = new URLSearchParams(
      calls('GET', 'catalog/admin/unlinked-brand-names?')[0]?.[1].split('?')[1],
    );
    expect(first.get('sort')).toBe('products');
    expect(first.get('direction')).toBe('desc');
    expect(first.has('view')).toBe(false);
    expect(screen.getByRole('link', { name: 'Back to brands' }).getAttribute('href')).toBe(
      '/catalog/brands',
    );
  });

  it('asks the Ignored view with view=ignored', async () => {
    serve({ 'GET catalog/admin/unlinked-brand-names': listOf([row()]) });
    mount();
    await screen.findByText('nestle co');
    fireEvent.click(screen.getByRole('button', { name: 'Ignored' }));
    await waitFor(() =>
      expect(
        calls('GET', 'catalog/admin/unlinked-brand-names?').some((each) =>
          each[1].includes('view=ignored'),
        ),
      ).toBe(true),
    );
  });

  it('links a name to its closest brand from the dialog and reads the list again', async () => {
    serve({
      'GET catalog/admin/unlinked-brand-names': listOf([row()]),
      'GET catalog/admin/brands?': ok({
        items: [{ id: id(2), name: 'Nestlé Health', status: 'active' }],
        nextAfterId: null,
      }),
      'POST catalog/admin/unlinked-brand-names/link': ok({
        brand: { id: id(1), name: 'Nestlé' },
        aliasesAdded: ['nestle co', 'Nestle Co.'],
        productsLinked: 6,
      }),
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Link to Nestlé' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/The 2 spellings are added to the spellings/)).toBeTruthy();
    expect(within(dialog).getByText(/6 products get that brand/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Link' }));
    await expectToast('“nestle co” is linked to Nestlé. 6 products now have this brand.');
    expect(call).toHaveBeenCalledWith(
      'POST',
      'catalog/admin/unlinked-brand-names/link',
      { nameKey: 'nestleco', brandId: id(1) },
      'csrf-1',
    );
  });

  it('says so when the brand is no longer live, and offers a reload', async () => {
    serve({
      'GET catalog/admin/unlinked-brand-names': listOf([row()]),
      'GET catalog/admin/brands?': ok({ items: [], nextAfterId: null }),
      'POST catalog/admin/unlinked-brand-names/link': refuse(409, 'brand.not-active'),
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Link to Nestlé' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Link' }));
    expect(await within(dialog).findByRole('button', { name: 'Reload' })).toBeTruthy();
  });

  it('names the brand that already holds a spelling, with a link to its page', async () => {
    serve({
      'GET catalog/admin/unlinked-brand-names': listOf([row()]),
      'GET catalog/admin/brands?': ok({ items: [], nextAfterId: null }),
      // The API names the holder in `details.brands` (a field the shared failure type omits).
      'POST catalog/admin/unlinked-brand-names/link': {
        ok: false,
        failure: {
          status: 409,
          code: 'brand.alias-taken',
          details: { brands: [{ id: id(3), name: 'Nestle Australia' }] },
        },
      } as unknown as ApiResult<unknown>,
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Link to Nestlé' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Link' }));
    const holder = await within(dialog).findByRole('link', { name: 'Nestle Australia' });
    expect(holder.getAttribute('href')).toBe(`/catalog/brands/${id(3)}`);
  });

  it('ignores a name from the row menu and offers Create brand… with the typed name', async () => {
    const assign = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, assign },
    });
    serve({
      'GET catalog/admin/unlinked-brand-names': listOf([row()]),
      'POST catalog/admin/unlinked-brand-names/ignore': ok({ changed: 1, skipped: 0 }),
    });
    mount();
    await act('nestle co', 'Ignore');
    await expectToast('1 name is ignored.');
    expect(call).toHaveBeenCalledWith(
      'POST',
      'catalog/admin/unlinked-brand-names/ignore',
      { ignored: true, nameKeys: ['nestleco'] },
      'csrf-1',
    );
    await act('nestle co', 'Create brand…');
    expect(assign).toHaveBeenCalledWith('/catalog/brands/new?name=nestle+co&fromUnlinked=nestleco');
    expect(newBrandFromName('A & B', 'aandb')).toBe(
      '/catalog/brands/new?name=A+%26+B&fromUnlinked=aandb',
    );
  });

  it('gives a reader the list without the Link button or the writes', async () => {
    granted = false;
    serve({ 'GET catalog/admin/unlinked-brand-names': listOf([row()]) });
    mount(false);
    await screen.findByText('nestle co');
    expect(screen.queryByRole('button', { name: 'Link to Nestlé' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for nestle co' }));
    expect(screen.queryByRole('menuitem', { name: 'Ignore' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Create brand…' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Open Nestlé' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'View products' })).toBeTruthy();
  });

  it('opens the products of a name with View products', async () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, assign },
    });
    try {
      serve({
        'GET catalog/admin/unlinked-brand-names': listOf([
          row({ name: 'A & B', nameKey: 'aandb' }),
        ]),
      });
      mount();
      await act('A & B', 'View products');
      expect(assign).toHaveBeenCalledWith(
        '/catalog/products?brandTextKey=aandb&brandName=A%20%26%20B',
      );
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });
});
