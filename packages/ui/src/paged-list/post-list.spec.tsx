// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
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

it('asks once when each answer gives the page a new config, and again when the source changes', async () => {
  function Page({ area }: { readonly area: string }) {
    const [, setAnswered] = useState<unknown>(null);
    return (
      <PagedSuperList
        config={{ ...config, postBody: { area } }}
        paging="pages"
        accountId="a"
        marketId="ZZ"
        csrfToken="t"
        onAnswer={(answer) => setAnswered({ answer })}
        runtime={runtime}
      />
    );
  }
  const { rerender } = render(<Page area="a-1" />);
  await screen.findByText('one');
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(asked()).toHaveLength(1);
  rerender(<Page area="a-2" />);
  await waitFor(() => expect(asked()).toHaveLength(2));
  expect(asked()[1]?.[2]).toMatchObject({ area: 'a-2' });
});

it('says that the rows on show may be old when a later read fails', async () => {
  const page = (refreshKey: number) => (
    <PagedSuperList
      config={config}
      paging="pages"
      accountId="a"
      marketId="ZZ"
      refreshKey={refreshKey}
      runtime={runtime}
    />
  );
  const { rerender } = render(page(0));
  await screen.findByText('one');
  callApi.mockResolvedValue({ ok: false, failure: { status: 429, code: 'request.throttled' } });
  rerender(page(1));
  await screen.findByText('not-updated');
  expect(screen.queryByText('error.unavailable')).toBeNull();
  expect(screen.getByText('one')).toBeTruthy();
});

it.each([
  ['address', { endpoint: 'things/other' }, 'things/other?'],
  ['parameters of the tab', { tabParams: () => ({ language: 'fa' }) }, 'language=fa'],
])('asks a GET list again when the %s changes', async (_name, change, part) => {
  const plain: { postBody?: unknown } & PagedListConfig<Row> = { ...config };
  delete plain.postBody;
  const page = (over: Partial<PagedListConfig<Row>>) => (
    <PagedSuperList
      config={{ ...plain, ...over }}
      paging="pages"
      accountId="a"
      marketId="ZZ"
      runtime={runtime}
    />
  );
  const reads = () => callApi.mock.calls.map(([, path]) => String(path));
  const { rerender } = render(page({}));
  await screen.findByText('one');
  rerender(page({}));
  expect(reads()).toHaveLength(1);
  rerender(page(change));
  await waitFor(() => expect(reads()).toHaveLength(2));
  expect(reads()[1]).toContain(part);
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
      runtime={{ ...runtime, useTranslations: () => numbered }}
    />,
  );
  await screen.findByText('row of page 1');
  fireEvent.click(screen.getByText('1093'));
  await screen.findByText('row of page 1093');
  expect(asked().at(-1)![2]).toMatchObject({ page: 1093, pageSize: 25 });
  expect(screen.queryByText(/too-many/)).toBeNull();
  expect(screen.queryByText('1094')).toBeNull();
});
