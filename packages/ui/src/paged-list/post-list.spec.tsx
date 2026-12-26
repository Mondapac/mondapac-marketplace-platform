// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PagedSuperList } from './paged-super-list.tsx';
import { payloadOf } from './saved.tsx';
import type { PagedListConfig, PagedListRuntime } from './types.ts';

// A list whose search may never sit in a URL: asked by POST, and its search is in no saved filter.

interface Row {
  readonly id: string;
}
const config: PagedListConfig<Row> = {
  ns: 'x',
  endpoint: 'things/list',
  postBody: { area: 'a-1' },
  rowId: (row) => row.id,
  rowName: (row) => row.id,
  tabs: ['all', 'far'],
  tabParams: (tab) => ({ view: tab }),
  search: { max: 10, saved: false },
  sorts: [
    { id: 'name', orders: ['A', 'Z'], defaultDirection: 'asc' },
    { id: 'size', orders: ['S', 'L'], defaultDirection: 'desc' },
  ],
  defaultSort: 'name',
  fixedColumns: ['name'],
  optionalColumns: [],
  defaultColumns: [],
  columnDefs: (id, header) => ({ id, header, primary: true, cell: (row) => row.id }),
  rowActions: () => [],
  savedKey: 'things',
  savedViews: true,
};
const callApi = vi.fn();
const words = Object.assign((key: string) => key, { has: () => true });
const runtime = {
  useTranslations: () => words,
  useLocale: () => 'en',
  callApi,
  savedFiltersPath: 'lists/saved',
} as unknown as PagedListRuntime;

beforeEach(() => {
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
        ? { items: [], canShare: false }
        : {
            items: [{ id: 'one' }],
            total: 1,
            page: 1,
            pageSize: 25,
            paging: 'pages',
            hasNext: false,
          },
    }),
  );
});
afterEach(cleanup);

const asked = () => callApi.mock.calls.filter(([, path]) => path === 'things/list');

it('asks by POST with the query in the body, from what the page opens it with', async () => {
  render(
    <PagedSuperList
      config={config}
      paging="pages"
      accountId="a"
      marketId="ZZ"
      csrfToken="t"
      initial={{ tab: 'far', sort: 'size', direction: 'desc', filters: { band: 'far' } }}
      runtime={runtime}
    />,
  );
  await screen.findByText('one');
  expect(asked()).toEqual([
    [
      'POST',
      'things/list',
      {
        area: 'a-1',
        view: 'far',
        band: 'far',
        sort: 'size',
        direction: 'desc',
        paging: 'pages',
        page: 1,
        pageSize: 25,
      },
      't',
    ],
  ]);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'secret' } });
  await waitFor(() => expect(asked().at(-1)![2]).toMatchObject({ q: 'secret' }));
  for (const [, path] of callApi.mock.calls) expect(path).not.toContain('secret');
});

it('keeps such a search out of a saved filter', () => {
  const query = {
    tab: 'far',
    q: 'secret',
    filters: {},
    sort: 'name',
    direction: 'asc',
    page: 1,
  } as const;
  expect(payloadOf(config, query)).not.toHaveProperty('q');
  expect(payloadOf({ ...config, search: { max: 10 } }, query)).toHaveProperty('q', 'secret');
});

it('starts again at the first page, with nothing ticked, when the body changes', async () => {
  const things = ['one', 'two'].map((id) => ({ id }));
  callApi.mockImplementation((_method: string, path: string, body?: { page?: number }) =>
    Promise.resolve({
      ok: true,
      status: 200,
      body: path.startsWith('lists/')
        ? { items: [], canShare: false }
        : {
            items: things,
            total: 60,
            page: body?.page,
            pageSize: 25,
            paging: 'pages',
            hasNext: true,
          },
    }),
  );
  const list = (period: string) => (
    <PagedSuperList
      config={{ ...config, exportEndpoint: 'x', postBody: { period } }}
      paging="pages"
      accountId="a"
      marketId="ZZ"
      csrfToken="t"
      runtime={runtime}
    />
  );
  const { rerender } = render(list('30d'));
  await screen.findByText('one');
  fireEvent.click(screen.getByRole('button', { name: /next/i }));
  await waitFor(() => expect(asked().at(-1)![2]).toMatchObject({ page: 2 }));
  const box = () => screen.getAllByRole<HTMLInputElement>('checkbox')[1]!;
  fireEvent.click(box());
  expect(box().checked).toBe(true);
  rerender(list('today'));
  await waitFor(() => expect(asked().at(-1)![2]).toMatchObject({ period: 'today', page: 1 }));
  expect(box().checked).toBe(false);
});

it('pages to the last row of a list longer than 100 pages', async () => {
  callApi.mockImplementation((_method: string, path: string, body?: { page?: number }) =>
    Promise.resolve({
      ok: true,
      status: 200,
      body: path.startsWith('lists/')
        ? { items: [], canShare: false }
        : {
            items: [{ id: `row of page ${body?.page ?? 1}` }],
            total: 27_306,
            page: body?.page ?? 1,
            pageSize: 25,
            paging: 'pages',
            hasNext: (body?.page ?? 1) < 1093,
          },
    }),
  );
  // Every button name carries its numbers, so the last page can be found.
  const numbered = Object.assign(
    (key: string, values?: Record<string, unknown>) =>
      values === undefined ? key : `${key} ${Object.values(values).join(' ')}`,
    { has: () => true },
  );
  render(
    <PagedSuperList
      config={config}
      paging="pages"
      accountId="a"
      marketId="ZZ"
      csrfToken="t"
      runtime={{ ...runtime, useTranslations: () => numbered } as unknown as PagedListRuntime}
    />,
  );
  await screen.findByText('row of page 1');
  fireEvent.click(screen.getByText('1093'));
  await screen.findByText('row of page 1093');
  expect(asked().at(-1)![2]).toMatchObject({ page: 1093, pageSize: 25 });
  expect(screen.queryByText(/too-many/)).toBeNull();
  expect(screen.queryByText('1094')).toBeNull();
});
