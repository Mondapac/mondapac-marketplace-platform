// @vitest-environment jsdom
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import type { ApiResult } from '../api/client.ts';

const callApi = vi.fn<(...args: unknown[]) => Promise<ApiResult<unknown>>>();
vi.mock('../api/client.ts', () => ({ callApi: (...args: unknown[]) => callApi(...args) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { BulkEditPage } from './bulk-edit-page.tsx';
import {
  changeOf,
  numberedByOffer,
  secondLookOf,
  suggestionsOf,
  type ChangeSetRowBody,
  type ChangeSetViewBody,
} from './suggestions-logic.ts';
import { agree } from '../../test/confirm-question.ts';

const SET_ID = '0190a000-0000-7000-8000-00000000d001';
const offer = (n: number) => `0190a000-0000-7000-8000-0000000000${String(n).padStart(2, '0')}`;
const variant = (n: number) => `0190a000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`;
const SOURCE = '0190a000-0000-7000-8000-0000000002c1';

const priceRow = (n: number, before: string, after: string, rowNo = n): ChangeSetRowBody => ({
  rowNo,
  target: { kind: 'offer-price', offerId: offer(n), variantId: variant(n) },
  before: { amount: before, currency: 'NZD' },
  after: { amount: after, currency: 'NZD' },
  baseVersion: 3,
  sourceLine: null,
  used: false,
});
const stockRow = (n: number, before: number, after: number): ChangeSetRowBody => ({
  rowNo: n,
  target: { kind: 'offer-stock', offerId: offer(n), variantId: variant(n), sourceId: SOURCE },
  before: { count: before },
  after: { count: after },
  baseVersion: 7,
  sourceLine: null,
  used: false,
});
const view = (rows: ChangeSetRowBody[], patch: Partial<ChangeSetViewBody> = {}) => ({
  id: SET_ID,
  kind: 'bulk-edit',
  state: 'live' as const,
  createdAt: '2026-12-09T10:00:00Z',
  expiresAt: '2099-12-09T10:30:00Z',
  rows,
  ...patch,
});

const ok = <T,>(body: T): ApiResult<T> => ({ ok: true, status: 200, body });

function routes(set: ChangeSetViewBody, put?: (path: string) => ApiResult<unknown>) {
  callApi.mockImplementation((...args: unknown[]) => {
    const [method, path, body] = args as [string, string, unknown];
    if (method === 'GET' && path.includes('/change-sets/')) return Promise.resolve(ok(set));
    if (method === 'GET' && path.startsWith('catalog/seller/offers?')) {
      return Promise.resolve(
        ok({
          items: [1, 2, 3].map((n) => ({
            offerId: offer(n),
            product: { name: `Tea ${n}`, productCode: `P${n}` },
          })),
        }),
      );
    }
    if (method === 'POST' && path === 'pricing/seller/regular-price-previews') {
      const lines = (body as { lines: { offerId: string; variantId: string }[] }).lines;
      return Promise.resolve(
        ok({ lines: lines.map((line) => ({ ...line, outcome: 'accepted', code: null })) }),
      );
    }
    if (method === 'PUT' && put !== undefined) return Promise.resolve(put(path));
    return Promise.resolve(ok(null));
  });
}

const mount = () =>
  render(
    <NextIntlClientProvider locale="en-NZ" messages={messages} timeZone="Pacific/Auckland">
      <BulkEditPage changeSetId={SET_ID} csrfToken="csrf-1" />
    </NextIntlClientProvider>,
  );

// The first render of this file is cold (module graph, next-intl, the staged-suggestion hooks) and
// the page then chains three mocked calls (the set, the names, the previews). On a busy CI runner
// that chain went past Testing Library's 1 s default wait before the Offer names arrived (main red
// on ef60271). The assertions stay the same; only the wait budget for async renders is wider.
beforeEach(() => {
  configure({ asyncUtilTimeout: 5000 });
  callApi.mockReset();
});
afterEach(() => {
  cleanup();
  configure({ asyncUtilTimeout: 1000 });
});

describe('the bulk edit logic', () => {
  it('numbers values by Offer and tells the change of each', () => {
    const items = numberedByOffer(
      suggestionsOf(
        view([priceRow(1, '1000', '1100'), stockRow(2, 4, 0), priceRow(1, '1000', '1300', 9)]),
      ),
    );
    expect(items.map((item) => item.line)).toEqual([1, 2, 1]);
    const [price, stock] = items;
    if (price === undefined || stock === undefined) throw new Error('no items');
    expect(changeOf(price, '11.00', 'NZD')).toEqual({ kind: 'percent', value: 10 });
    expect(changeOf(price, 'x', 'NZD')).toBeNull();
    expect(changeOf(stock, '0', 'NZD')).toEqual({ kind: 'count', value: -4 });
  });

  it('asks for a second look above 50 values, over 20% or stock to 0, and not otherwise', () => {
    const small = suggestionsOf(view([priceRow(1, '1000', '1100')]));
    expect(secondLookOf(small, { [small[0]?.key ?? '']: '11.00' }, 'NZD')).toBeNull();
    expect(secondLookOf(small, { [small[0]?.key ?? '']: '12.10' }, 'NZD')).toEqual({
      values: 1,
      big: 1,
      toZero: 0,
    });
    const zero = suggestionsOf(view([stockRow(2, 4, 0)]));
    expect(secondLookOf(zero, { [zero[0]?.key ?? '']: '0' }, 'NZD')?.toZero).toBe(1);
    const many = suggestionsOf(
      view(Array.from({ length: 51 }, (_, i) => priceRow(i + 1, '1000', '1050'))),
    );
    const texts = Object.fromEntries(many.map((item) => [item.key, '10.50']));
    expect(secondLookOf(many, texts, 'NZD')).toEqual({ values: 51, big: 0, toZero: 0 });
  });
});

describe('the bulk edit review page', () => {
  it('shows each Offer by name with the value now, the suggestion and the change', async () => {
    routes(view([priceRow(1, '1000', '1100'), priceRow(2, '2000', '2600')]));
    mount();
    expect(await screen.findByRole('link', { name: 'Tea 1' })).toBeTruthy();
    const field = screen.getByLabelText<HTMLInputElement>('New price for Tea 1');
    expect(field.value).toBe('11.00');
    expect(screen.getByText('+10%')).toBeTruthy();
    expect(screen.getByText('+30%')).toBeTruthy();
    expect(await screen.findAllByText('Goes live when saved')).toHaveLength(2);
    // The names come from the seller's own list, by id.
    const names = callApi.mock.calls.find(
      ([m, p]) => m === 'GET' && String(p).startsWith('catalog'),
    );
    expect(String(names?.[1])).toContain(
      `offerIds=${encodeURIComponent(`${offer(1)},${offer(2)}`)}`,
    );
  });

  it('filters the changes over 20%', async () => {
    routes(view([priceRow(1, '1000', '1100'), priceRow(2, '2000', '2600')]));
    mount();
    // Wait for the names first: before they arrive the links read "Offer", and "Tea 1 is gone"
    // would already be true.
    await screen.findByRole('link', { name: 'Tea 1' });
    fireEvent.click(await screen.findByRole('button', { name: 'Over 20% · 1' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Tea 1' })).toBeNull());
    expect(await screen.findByRole('link', { name: 'Tea 2' })).toBeTruthy();
  });

  it('asks for a second look before a big change is sent, then saves at the version read', async () => {
    routes(view([priceRow(2, '2000', '2600')]), () =>
      ok({ status: 'applied', seriesVersion: 4, recordId: null, effectiveFrom: null }),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Save 1 change' }));
    expect(await screen.findByText('Look again before saving')).toBeTruthy();
    expect(callApi.mock.calls.some(([m]) => m === 'PUT')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(callApi.mock.calls.some(([m]) => m === 'PUT')).toBe(true));
    const put = callApi.mock.calls.find(([m]) => m === 'PUT');
    expect(put?.[1]).toBe(`pricing/seller/offers/${offer(2)}/variants/${variant(2)}/regular-price`);
    expect(put?.[2]).toEqual({ amount: '2600', currency: 'NZD', expectedVersion: 3 });
  });

  it('saves a small change straight away', async () => {
    routes(view([priceRow(1, '1000', '1100')]), () =>
      ok({ status: 'applied', seriesVersion: 4, recordId: null, effectiveFrom: null }),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Save 1 change' }));
    await waitFor(() => expect(callApi.mock.calls.some(([m]) => m === 'PUT')).toBe(true));
    expect(screen.queryByText('Look again before saving')).toBeNull();
  });

  it('says so when the set is no longer open, and discards on request', async () => {
    routes(view([], { state: 'expired' }));
    mount();
    expect(await screen.findByText('These suggestions are no longer open')).toBeTruthy();
    cleanup();
    routes(view([priceRow(1, '1000', '1100')]));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Discard all' }));
    await agree('Discard');
    expect(await screen.findByText('Suggestions discarded. Nothing was saved.')).toBeTruthy();
    expect(callApi.mock.calls.some(([m, p]) => m === 'DELETE' && String(p).endsWith(SET_ID))).toBe(
      true,
    );
  });
});
