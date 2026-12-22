// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

import { callApi, type ApiResult } from '../api/client.ts';
import { CategoriesView } from './categories-view.tsx';
import { CategoryPage } from './category-page.tsx';
import type { CategoryRow, DetailBody, TreeBody } from './types.ts';

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const row = (
  n: number,
  parent: number | null,
  depth: number,
  name: string,
  over: Partial<CategoryRow> = {},
): CategoryRow => ({
  id: id(n),
  parentId: parent === null ? null : id(parent),
  slug: `c-${n}`,
  status: 'active',
  mergedIntoId: null,
  names: [{ locale: 'en', name }],
  depth,
  position: 0,
  version: 1,
  counts: { liveProducts: n, liveProductsDirect: 0, offers: 0 },
  featureSetId: null,
  featureSetCode: null,
  featureSetFromCategoryId: null,
  inherited: false,
  ...over,
});
const tree = (over: Partial<TreeBody> = {}): TreeBody => ({
  treeVersion: 1,
  defaultLocale: 'en',
  supportedLocales: ['en', 'fa'],
  requiredLocales: ['en'],
  complete: true,
  categories: [
    row(1, null, 0, 'Pantry'),
    row(2, 1, 1, 'Rice'),
    row(3, 2, 2, 'Basmati', {
      names: [
        { locale: 'en', name: 'Basmati' },
        { locale: 'fa', name: 'باسماتی' },
      ],
    }),
    row(4, 1, 1, 'Oils', { status: 'archived' }),
    row(5, null, 0, 'Drinks'),
  ],
  actions: {},
  ...over,
});
const detail = (r: CategoryRow, over: Partial<DetailBody> = {}): DetailBody => ({
  category: r,
  path: [
    { id: id(1), slug: 'c-1', name: 'Pantry' },
    { id: r.id, slug: r.slug, name: r.names[0]?.name ?? null },
  ],
  requiredLocales: ['en'],
  missingLocales: [],
  revisions: [
    {
      revisionNo: 1,
      changeKind: 'create',
      authorKind: 'seed',
      authorAccountId: null,
      parentId: null,
      names: r.names,
      createdAt: '2026-10-01T01:00:00.000Z',
    },
  ],
  complete: true,
  actions: {},
  details: {
    texts: r.names.map((entry) => ({
      locale: entry.locale,
      name: entry.name,
      shortDescription: null,
      keywords: [],
    })),
    seo: { title: null, description: null, noindex: false },
    showInMenu: true,
    imageId: null,
    hiddenById: null,
  },
  treeVersion: 1,
  ...over,
});
const ok = (body: unknown): ApiResult<unknown> => ({ ok: true, status: 200, body });

function serve(routes: Record<string, ApiResult<unknown>>) {
  call.mockImplementation(((_method: string, path: string) => {
    const hit = Object.keys(routes)
      .filter((key) => path.startsWith(key))
      .sort((a, b) => b.length - a.length)[0];
    return Promise.resolve(
      hit === undefined ? { ok: false, failure: { status: 500, code: 'x' } } : routes[hit],
    );
  }) as never);
}
const wide = (matches: boolean) =>
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches, addEventListener() {}, removeEventListener() {} }),
  });
const view = (ui: React.ReactElement) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  call.mockReset();
  push.mockReset();
  wide(true);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('CategoriesView', () => {
  it('offers Export and Import only with the import key', async () => {
    serve({ 'catalog/admin/categories': ok(tree()) });
    const { unmount } = view(<CategoriesView canEdit canImport />);
    await screen.findAllByRole('treeitem');
    expect(
      screen.getByRole('button', { name: 'Export the category tree as a CSV file' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Export the category tree as an XLSX file' }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Import' }).getAttribute('href')).toBe(
      '/catalog/categories/import',
    );
    unmount();
    view(<CategoriesView canEdit />);
    await screen.findAllByRole('treeitem');
    expect(
      screen.queryByRole('button', { name: 'Export the category tree as a CSV file' }),
    ).toBeNull();
    expect(screen.queryByRole('link', { name: 'Import' })).toBeNull();
  });

  it('shows the spinner only on the export button that was pressed', async () => {
    serve({ 'catalog/admin/categories': ok(tree()) });
    let finish: (value: Response) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (finish = resolve))),
    );
    view(<CategoriesView canEdit canImport />);
    await screen.findAllByRole('treeitem');
    const csv = screen.getByRole('button', { name: 'Export the category tree as a CSV file' });
    const xlsx = screen.getByRole('button', { name: 'Export the category tree as an XLSX file' });
    fireEvent.click(xlsx);
    await waitFor(() => expect(xlsx.getAttribute('aria-busy')).toBe('true'));
    expect(csv.getAttribute('aria-busy')).toBeNull();
    expect((csv as HTMLButtonElement).disabled).toBe(true);
    finish({ ok: false, status: 500 } as Response);
    await waitFor(() => expect(xlsx.getAttribute('aria-busy')).toBeNull());
    expect((csv as HTMLButtonElement).disabled).toBe(false);
  });

  it('filters the tree by attribute set, own or inherited, and clears it', async () => {
    const withSets = tree({
      categories: [
        row(1, null, 0, 'Pantry'),
        row(2, 1, 1, 'Rice', { featureSetId: 'fs-a', featureSetCode: 'grocery' }),
        row(3, 2, 2, 'Basmati', {
          featureSetId: 'fs-a',
          featureSetCode: 'grocery',
          featureSetFromCategoryId: id(2),
          inherited: true,
        }),
        row(4, 1, 1, 'Oils', { featureSetId: 'fs-b', featureSetCode: 'oils' }),
        row(5, null, 0, 'Drinks'),
      ],
    });
    serve({
      'catalog/admin/categories': ok(withSets),
      'catalog/admin/feature-sets': ok({
        truncated: false,
        items: [
          { id: 'fs-a', code: 'grocery', status: 'active' },
          { id: 'fs-b', code: 'oils', status: 'draft' },
        ],
      }),
    });
    view(<CategoriesView canEdit />);
    await screen.findAllByRole('treeitem');
    const select = await screen.findByLabelText<HTMLSelectElement>('Attribute set');
    fireEvent.change(select, { target: { value: 'fs-a' } });
    await waitFor(() =>
      expect(screen.getAllByRole('treeitem').map((el) => el.textContent)).toEqual([
        expect.stringContaining('Pantry'),
        expect.stringContaining('Rice'),
        expect.stringContaining('Basmati'),
      ]),
    );
    expect(
      screen.getByText('Matching categories are shown with the categories above them.'),
    ).toBeTruthy();
    fireEvent.change(select, { target: { value: '' } });
    await waitFor(() => expect(screen.getAllByRole('treeitem')).toHaveLength(4));
  });

  it('leaves the attribute set filter out when the sets cannot be read', async () => {
    serve({ 'catalog/admin/categories': ok(tree()) });
    view(<CategoriesView canEdit />);
    await screen.findAllByRole('treeitem');
    expect(screen.queryByLabelText('Attribute set')).toBeNull();
  });

  it('lists the departments open one level, as a tree with levels and counts', async () => {
    serve({ 'catalog/admin/categories': ok(tree()) });
    view(<CategoriesView canEdit />);
    const items = await screen.findAllByRole('treeitem');
    expect(items.map((el) => el.textContent)).toEqual([
      expect.stringContaining('Pantry'),
      expect.stringContaining('Rice'),
      expect.stringContaining('Oils'),
      expect.stringContaining('Drinks'),
    ]);
    expect(items[0]?.getAttribute('aria-level')).toBe('1');
    expect(items[1]?.getAttribute('aria-level')).toBe('2');
    expect(items[0]?.getAttribute('aria-expanded')).toBe('true');
    expect(within(items[2]!).getByText('Archived')).toBeTruthy();
    expect(screen.queryByText("Your role can't change categories.")).toBeNull();
  });

  it('shows "at least" when the counts are partial, and the view-only note for a reader', async () => {
    serve({ 'catalog/admin/categories': ok(tree({ complete: false })) });
    view(<CategoriesView canEdit={false} />);
    await screen.findAllByRole('treeitem');
    expect(screen.getAllByText(/at least/).length).toBeGreaterThan(0);
    // A partial count of nothing is a plain 0, never "at least 0".
    expect(screen.queryByText('at least 0')).toBeNull();
    expect(screen.getByText("Your role can't change categories.")).toBeTruthy();
  });

  it('moves with the keyboard: Down, Right to open, Left to close, End', async () => {
    serve({ 'catalog/admin/categories': ok(tree()) });
    view(<CategoriesView canEdit />);
    const first = (await screen.findAllByRole('treeitem'))[0]!;
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement?.textContent).toContain('Rice'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await waitFor(() => expect(screen.getByText('Basmati')).toBeTruthy());
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    await waitFor(() => expect(screen.queryByText('Basmati')).toBeNull());
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    await waitFor(() => expect(document.activeElement?.textContent).toContain('Drinks'));
  });

  it('keeps one tab stop', async () => {
    serve({ 'catalog/admin/categories': ok(tree()) });
    view(<CategoriesView canEdit />);
    const items = await screen.findAllByRole('treeitem');
    expect(items.filter((el) => el.tabIndex === 0)).toHaveLength(1);
  });

  it('shows the details of the picked category beside the tree, with its tabs', async () => {
    const rice = tree().categories[1]!;
    serve({
      [`catalog/admin/categories/${id(2)}/revisions`]: ok({
        items: [
          {
            no: 2,
            at: '2026-11-28T07:24:00Z',
            by: { kind: 'member', displayName: 'Sara K.' },
            source: 'admin',
            bulk: false,
            created: false,
            summary: [{ group: 'settings', count: 1 }],
          },
          {
            no: 1,
            at: '2026-11-28T07:20:00Z',
            by: { kind: 'system', displayName: null },
            source: 'seed',
            bulk: false,
            created: true,
            summary: [{ group: 'settings', count: 1 }],
          },
        ],
        next: null,
      }),
      [`catalog/admin/categories/${id(2)}/changes`]: ok({
        items: [
          {
            group: 'settings',
            field: 'visible',
            label: 'Visible on storefront',
            item: null,
            locale: null,
            before: 'Hidden',
            after: 'Shown',
            revisionNo: 2,
            at: '2026-11-28T07:24:00Z',
            by: { kind: 'member', displayName: 'Sara K.' },
            source: 'admin',
          },
        ],
        total: 1,
        page: 1,
        pageSize: 50,
        paging: 'pages',
        hasNext: false,
      }),
      'catalog/admin/categories/': ok(detail(rice)),
      'catalog/admin/categories': ok(tree()),
    });
    view(<CategoriesView canEdit />);
    fireEvent.click((await screen.findAllByRole('treeitem'))[1]!);
    expect(await screen.findByRole('heading', { name: 'Rice' })).toBeTruthy();
    expect(screen.getByText('c-2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    // The newest card opens with its changes as a Before / After table.
    expect(await screen.findByText('Visible on storefront')).toBeTruthy();
    expect(screen.getByText('Shown')).toBeTruthy();
    // The shared Timeline (revision history phase 2): one card per revision, named author.
    expect(await screen.findByText('Revision 2')).toBeTruthy();
    expect(screen.getByText('1 setting changed')).toBeTruthy();
    expect(screen.getByText(/Sara K\./)).toBeTruthy();
    expect(screen.getByText('Revision 1')).toBeTruthy();
    expect(screen.getByText('Created')).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      'GET',
      `catalog/admin/categories/${id(2)}/revisions?limit=20`,
    );
    // The pane has no room for the Changes super list: it opens the category's page there.
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }));
    expect(push).toHaveBeenCalledWith(`/catalog/categories/${id(2)}?tab=history&view=changes`);
  });

  it('opens the details as a page on a narrow screen', async () => {
    wide(false);
    serve({ 'catalog/admin/categories': ok(tree()) });
    view(<CategoriesView canEdit />);
    fireEvent.click((await screen.findAllByRole('treeitem'))[1]!);
    expect(push).toHaveBeenCalledWith(`/catalog/categories/${id(2)}`);
  });

  it('a search finds a deep category with its ancestors; no match says so', async () => {
    serve({ 'catalog/admin/categories': ok(tree()) });
    view(<CategoriesView canEdit />);
    await screen.findAllByRole('treeitem');
    fireEvent.change(screen.getByLabelText('Search categories'), { target: { value: 'basm' } });
    await waitFor(() =>
      expect(screen.getAllByRole('treeitem').map((el) => el.textContent)).toEqual([
        expect.stringContaining('Pantry'),
        expect.stringContaining('Rice'),
        expect.stringContaining('Basmati'),
      ]),
    );
    fireEvent.change(screen.getByLabelText('Search categories'), { target: { value: 'zzz' } });
    expect(await screen.findByText('No categories match "zzz".')).toBeTruthy();
  });

  it('filters by status', async () => {
    serve({ 'catalog/admin/categories': ok(tree()) });
    view(<CategoriesView canEdit />);
    await screen.findAllByRole('treeitem');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'archived' } });
    expect(screen.getAllByRole('treeitem').map((el) => el.textContent)).toEqual([
      expect.stringContaining('Pantry'),
      expect.stringContaining('Oils'),
    ]);
  });

  it('says the status has no categories when only the status filter is set', async () => {
    serve({ 'catalog/admin/categories': ok(tree()) });
    view(<CategoriesView canEdit />);
    await screen.findAllByRole('treeitem');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'merged' } });
    expect(await screen.findByText('No categories have this status.')).toBeTruthy();
    expect(screen.queryByText(/No categories match/)).toBeNull();
  });

  it('says so when there are no categories, and offers a retry on a failed load', async () => {
    serve({ 'catalog/admin/categories': ok(tree({ categories: [] })) });
    view(<CategoriesView canEdit />);
    expect(await screen.findByText('No categories yet.')).toBeTruthy();
    cleanup();
    serve({ 'catalog/admin/categories': { ok: false, failure: { status: 503, code: 'x' } } });
    view(<CategoriesView canEdit />);
    expect(await screen.findByText("We couldn't load categories. Try again.")).toBeTruthy();
    serve({ 'catalog/admin/categories': ok(tree()) });
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect((await screen.findAllByRole('treeitem')).length).toBeGreaterThan(0);
  });
});

describe('CategoryPage', () => {
  it('shows one category with a way back, and Persian names right to left', async () => {
    const basmati = tree().categories[2]!;
    serve({
      'catalog/admin/categories/': ok(detail(basmati, { requiredLocales: ['en', 'fa'] })),
    });
    view(<CategoryPage id={basmati.id} canEdit={false} />);
    expect(await screen.findByRole('heading', { name: 'Basmati' })).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Back to the category tree' }).getAttribute('href'),
    ).toBe('/catalog/categories');
    expect(screen.getByText("Your role can't change categories.")).toBeTruthy();
    // The Persian name reads right to left, in its own language.
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'fa' } });
    const persian = screen.getByLabelText<HTMLInputElement>('Name (Persian)');
    expect(persian.value).toBe('باسماتی');
    expect(persian.getAttribute('dir')).toBe('rtl');
    expect(persian.readOnly).toBe(true);
  });

  it('shows a missing locale and answers not found for an unknown category', async () => {
    const rice = tree().categories[1]!;
    serve({
      'catalog/admin/categories/': ok(
        detail(rice, { requiredLocales: ['en', 'fa'], missingLocales: ['fa'] }),
      ),
    });
    view(<CategoryPage id={rice.id} canEdit />);
    expect(await screen.findByText(/no name yet: fa/)).toBeTruthy();
    cleanup();
    serve({ 'catalog/admin/categories/': { ok: false, failure: { status: 404, code: 'x' } } });
    view(<CategoryPage id={id(9)} canEdit />);
    expect(await screen.findByText('This category was not found.')).toBeTruthy();
  });

  it('reads the impact on the Products tab and says "at least" when it is partial', async () => {
    const rice = tree().categories[1]!;
    serve({
      'catalog/admin/categories/': ok(detail(rice)),
      [`catalog/admin/categories/${rice.id}/impact?action=archive`]: ok({
        action: 'archive',
        products: 4,
        directProducts: 1,
        offers: 6,
        listedOffers: 5,
        offersWithActiveTag: 2,
        descendants: 3,
        complete: false,
      }),
    });
    view(<CategoryPage id={rice.id} canEdit />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Products' }));
    expect(await screen.findByText('at least 4')).toBeTruthy();
    expect(screen.getByText('Categories under it')).toBeTruthy();
  });
});
