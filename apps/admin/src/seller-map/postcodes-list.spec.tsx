// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { PostcodesPage } from './postcodes-page.tsx';
import type { PostcodesKeys, PostcodesTab } from './postcodes-list.tsx';

// "Show all" of the seller map, on an invented Market. What it asks, and that no postcode is in a URL.

const call = vi.mocked(callApi);
const ACTIVITY = '0190a000-0000-7000-8000-0000000000aa';
const ALL: PostcodesKeys = { postcodes: true, products: true, money: true, orders: true };
const row = (postcode: string, distance: number | null, band: string, over: object = {}) => ({
  postcode,
  council: null,
  distance,
  band,
  selling: 0,
  gmvWithTax: { amountMinor: '0', currency: 'ZAR' },
  ...over,
});
const ANSWER = {
  items: [row('Z1A', null, 'far'), row('Z2B', 0, 'near', { selling: 2 })],
  total: 2,
  page: 1,
  pageSize: 25,
  paging: 'pages',
  hasNext: false,
  areaName: 'Zed City',
  councils: [],
  money: { status: 'ok', currency: 'ZAR' },
};
const saved = vi.fn();

function page(
  tab: PostcodesTab,
  keys: PostcodesKeys = ALL,
  activityId: string | null = null,
  area: string | null = 'zed-city',
) {
  return (
    <NextIntlClientProvider locale="en-ZA" messages={messages}>
      <PostcodesPage
        title="Postcodes by distance and sales"
        place={{ region: 'ZR', area }}
        activityId={activityId}
        tab={tab}
        keys={keys}
        market={{
          postcodeLabel: 'Zip code',
          councilLabel: null,
          coverage: { unit: 'mi', near: 3, far: 6 },
        }}
        selection={{ id: '7d' }}
        today="2026-12-26"
        zone="Europe/London"
        csrfToken="csrf-1"
        accountId="acc"
        marketId="ZZ"
        paging="pages"
      />
    </NextIntlClientProvider>
  );
}
const asked = () =>
  call.mock.calls.filter(([, path]) => path.endsWith('postcodes/list')).map(([, , body]) => body);
const BASE = { region: 'ZR', area: 'zed-city', period: '7d', page: 1, paging: 'pages' };

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
  window.matchMedia = ((query: string) => ({
    matches: query.includes('min-width'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  call.mockImplementation((method, path, body) => {
    const ok = (value: object) => Promise.resolve({ ok: true, status: 200, body: value } as never);
    if (path.endsWith('postcodes/list')) return ok(ANSWER);
    if (path.startsWith('lists/')) {
      if (method === 'POST') saved(body);
      return ok({ items: [], canShare: false });
    }
    if (path.startsWith('catalog/')) {
      return ok({
        items: [{ id: ACTIVITY, code: 'butcher', names: { zz: 'Butcher' } }],
        locales: { default: 'zz' },
      });
    }
    return Promise.resolve({ ok: false, failure: { status: 404, code: 'x' } } as never);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('opens at the farthest from the Coverage view, asked once and by POST', async () => {
  render(page('far', ALL, ACTIVITY));
  const nobody = await screen.findByRole('row', { name: /Z1A/ });
  expect(nobody.textContent).toContain('None');
  expect(screen.getByRole('navigation', { name: 'Where this list is' }).textContent).toContain(
    'Zed City',
  );
  expect(screen.getByText(/^Distances are as of now/)).toBeTruthy();
  await screen.findByRole('columnheader', { name: 'Zip code' });
  const lists = call.mock.calls.filter(([, path]) => path.endsWith('postcodes/list'));
  expect(lists.map(([method, path, , token]) => [method, path, token])).toEqual([
    ['POST', 'dashboard/admin/seller-map/postcodes/list', 'csrf-1'],
  ]);
  expect(asked()[0]).toMatchObject({
    ...BASE,
    view: 'far',
    sort: 'distance',
    direction: 'desc',
    activityId: ACTIVITY,
  });
});

it('opens at the highest sales from the Sales view', async () => {
  render(page('sales'));
  await screen.findByRole('row', { name: /Z2B/ });
  expect(asked()[0]).toMatchObject({ view: 'sales', sort: 'gmv', direction: 'desc' });
  expect(screen.getByRole('link', { name: 'Back to the map' }).getAttribute('href')).toBe(
    '/analytics/seller-map?period=7d&view=sales&region=ZR&area=zed-city',
  );
});

it('keeps a search out of every address', async () => {
  render(page('all'));
  await screen.findByRole('row', { name: /Z1A/ });
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search postcodes' }), {
    target: { value: 'Z1' },
  });
  await waitFor(() => expect(asked().at(-1)).toMatchObject({ q: 'Z1' }));
  for (const [, path] of call.mock.calls) expect(path).not.toContain('Z1');
  expect(window.location.href).not.toContain('Z1');
});

it('exports the ticked postcodes in the body, in the order of the list', async () => {
  const file = vi.fn<typeof fetch>(() => Promise.resolve(new Response('x', { status: 503 })));
  vi.stubGlobal('fetch', file);
  render(page('far'));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Z1A' }));
  fireEvent.click(screen.getAllByRole('button', { name: /Bulk action/ })[0]!);
  fireEvent.click(await screen.findByRole('menuitem', { name: /Export/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Export postcodes' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
  await waitFor(() => expect(file).toHaveBeenCalled());
  const [path, init] = file.mock.calls[0] as unknown as [string, RequestInit];
  expect(path).toBe('/api/dashboard/admin/seller-map/postcodes/export');
  expect(init).toMatchObject({ method: 'POST', cache: 'no-store' });
  // The route takes exactly these fields.
  expect(JSON.parse(init.body as string)).toEqual({
    region: 'ZR',
    area: 'zed-city',
    period: '7d',
    view: 'far',
    sort: 'distance',
    direction: 'desc',
    format: 'csv',
    ids: ['Z1A'],
  });
});

it('offers neither distance nor sales without their keys', async () => {
  render(page('far', { ...ALL, products: false, money: false }, ACTIVITY));
  await screen.findByRole('row', { name: /Z1A/ });
  expect(asked()[0]).toMatchObject({ view: 'all', sort: 'postcode' });
  expect(asked()[0]).not.toHaveProperty('activityId');
  expect(screen.queryByRole('tab', { name: 'No seller nearby' })).toBeNull();
  expect(screen.queryByRole('columnheader', { name: /GMV|Nearest seller/ })).toBeNull();
  expect(screen.queryByRole('group', { name: 'Period' })).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
});

it('asks nothing without the key of postcodes or without a service area', () => {
  const { unmount } = render(page('all', { ...ALL, postcodes: false }));
  expect(screen.getByText(/need access to business details/)).toBeTruthy();
  unmount();
  render(page('all', ALL, null, null));
  expect(screen.getByText(/^Open this list from the Sales or Coverage view/)).toBeTruthy();
  expect(asked()).toEqual([]);
});
