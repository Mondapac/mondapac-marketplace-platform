// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PagedSuperList } from './paged-super-list.tsx';
import type { PagedFilterField, PagedListConfig, PagedListRuntime, PagedQuery } from './types.ts';

// The filters a list opens with, a route that stops counting, and a page that keeps the query.

interface Row {
  readonly id: string;
}
const config: PagedListConfig<Row> = {
  ns: 'x',
  endpoint: 'things',
  rowId: (row) => row.id,
  rowName: (row) => row.id,
  tabs: ['all', 'far'],
  tabParam: 'view',
  sorts: [{ id: 'name', orders: ['A', 'Z'], defaultDirection: 'asc' }],
  defaultSort: 'name',
  startFilters: { age: 'new' },
  fixedColumns: ['name'],
  optionalColumns: [],
  defaultColumns: [],
  columnDefs: (id, header) => ({ id, header, primary: true, cell: (row) => row.id }),
  rowActions: () => [],
  hideEmptyActions: true,
  savedKey: 'things',
  savedViews: true,
};
const fields: readonly PagedFilterField[] = [
  { id: 'age', label: 'Age', options: [{ value: 'new', label: 'New' }] },
];
const saved = {
  id: 's-1',
  listKey: 'things',
  name: 'Mine',
  visibility: 'me',
  payload: { v: 1, view: 'far', filters: {}, sort: 'name', direction: 'asc' },
  ownedByMe: true,
  canManage: true,
};
const callApi = vi.fn();
const words = Object.assign(
  (key: string, values?: object) =>
    values === undefined ? key : `${key} ${JSON.stringify(values)}`,
  { has: () => true },
);
const runtime = {
  useTranslations: () => words,
  useLocale: () => 'en',
  callApi,
  savedFiltersPath: 'lists/saved',
} as unknown as PagedListRuntime;
const onQuery = vi.fn<(query: PagedQuery) => void>();

beforeEach(() => {
  onQuery.mockReset();
  callApi.mockReset();
  window.matchMedia = (() => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  callApi.mockImplementation((_method: string, path: string) =>
    Promise.resolve({
      ok: true,
      status: 200,
      body: path.startsWith('lists/')
        ? { items: [saved], canShare: false }
        : {
            items: [{ id: 'one' }],
            total: 100,
            totalCapped: true,
            page: 1,
            pageSize: 25,
            paging: 'pages',
            hasNext: true,
          },
    }),
  );
});
afterEach(cleanup);

const list = () =>
  render(
    <PagedSuperList
      config={config}
      paging="pages"
      accountId="a"
      marketId="ZZ"
      csrfToken="t"
      fields={fields}
      onQuery={onQuery}
      runtime={runtime}
    />,
  );
const asked = () =>
  callApi.mock.calls
    .map(([, path]) => String(path))
    .filter((path) => path.startsWith('things?'))
    .map((path) => new URLSearchParams(path.split('?')[1]));

it('opens with its start filters as chips that Clear all takes off, and tells the page', async () => {
  list();
  await screen.findByText('one');
  expect(asked()[0]!.get('age')).toBe('new');
  expect(onQuery).toHaveBeenLastCalledWith(expect.objectContaining({ filters: { age: 'new' } }));
  fireEvent.click(screen.getByRole('button', { name: 'clear-all' }));
  await waitFor(() => expect(asked().at(-1)!.has('age')).toBe(false));
  expect(onQuery).toHaveBeenLastCalledWith(expect.objectContaining({ filters: {} }));
});

it('never adds them to a saved filter without them, and starts a built-in tab with them again', async () => {
  list();
  fireEvent.click(await screen.findByRole('button', { name: /Mine/ }));
  await waitFor(() => expect(asked().at(-1)!.get('view')).toBe('far'));
  expect(asked().at(-1)!.has('age')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'tab.all' }));
  await waitFor(() => expect(asked().at(-1)!.get('age')).toBe('new'));
});

it('says "more than" where the route stopped counting, and shows no menu without an action', async () => {
  list();
  await screen.findByText('one');
  expect(screen.getByText(/^range-capped/)).toBeTruthy();
  expect(screen.getByText(/^match-capped/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'bulk.button' })).toBeNull();
});
