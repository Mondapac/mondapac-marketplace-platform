// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import type { ApiResult } from '../api/client.ts';

const callApi = vi.fn<(...args: unknown[]) => Promise<ApiResult<unknown>>>();
vi.mock('../api/client.ts', () => ({ callApi: (...args: unknown[]) => callApi(...args) }));

import {
  changeSetNoticeKey,
  failureKey,
  filterRows,
  pageCount,
  pageOf,
  suggestionOf,
  toBase64,
  type PriceListResult,
  type ResultRow,
} from './price-list-logic.ts';
import { PriceListPage } from './price-list-page.tsx';

const row = (line: number, patch: Partial<ResultRow> = {}): ResultRow => ({
  line,
  barcode: null,
  sku: null,
  name: `Item ${line}`,
  size: null,
  brand: null,
  priceMinor: '700',
  stock: 9,
  match: { status: 'not-on-platform' },
  current: null,
  ...patch,
});
const selling = (line: number, now: string | null, stockNow: number | null): ResultRow =>
  row(line, {
    sku: `SKU-${line}`,
    match: { status: 'already-selling', by: 'sku', offerId: `offer-${line}` },
    current: { state: 'ready', variantId: 'v', priceNowMinor: now, stockNow },
  });

const RESULT: PriceListResult = {
  header: ['SKU', 'Price', 'Stock'],
  hasHeader: true,
  mappingGuessed: true,
  currency: 'AUD',
  rows: [
    selling(2, '500', 4),
    row(3, { match: { status: 'matched', by: 'barcode', product: null, offerId: null } }),
    row(4, { match: { status: 'cant-sell', reason: 'not-your-categories' } }),
    row(5, {
      match: {
        status: 'already-selling',
        by: 'sku',
        offerId: 'o',
      },
      current: { state: 'several-variants', variantId: null, priceNowMinor: null, stockNow: null },
    }),
  ],
  skipped: [{ line: 6, reason: 'price-list.row-bad-price' }],
  counts: { 'already-selling': 2, matched: 1, 'cant-sell': 1 },
  changeSet: {
    id: 'a'.repeat(8) + '-aaaa-aaaa-aaaa-' + 'a'.repeat(12),
    kind: 'price-list',
    expiresAt: '2026-12-09T10:30:00Z',
    rows: 2,
    unchanged: 0,
    withheld: 0,
    outOfRange: 0,
  },
  changeSetNotice: null,
};

const ok = <T,>(body: T): ApiResult<T> => ({ ok: true, status: 200, body });
const mount = (maxFileBytes?: number) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <PriceListPage csrfToken="csrf-1" {...(maxFileBytes === undefined ? {} : { maxFileBytes })} />
    </NextIntlClientProvider>,
  );
const paste = (text: string) =>
  fireEvent.change(screen.getByLabelText('Paste your list'), { target: { value: text } });
const readButton = () => screen.getByRole('button', { name: 'Read the list' });

beforeEach(() => callApi.mockReset());
afterEach(() => cleanup());

describe('the price list logic', () => {
  it('filters by status and search, and pages by 50', () => {
    const rows = [...RESULT.rows];
    expect(filterRows(rows, 'matched', '').map((r) => r.line)).toEqual([3]);
    expect(filterRows(rows, 'all', 'sku-2').map((r) => r.line)).toEqual([2]);
    expect(filterRows(rows, 'cant-sell', 'sku-2')).toEqual([]);
    const many = Array.from({ length: 120 }, (_, i) => i);
    expect(pageCount(many.length)).toBe(3);
    expect(pageOf(many, 3)).toHaveLength(20);
    expect(pageOf(many, 99)[0]).toBe(100);
    expect(pageCount(0)).toBe(1);
  });

  it('suggests only the values that differ, and only for a comparable Offer', () => {
    expect(suggestionOf(selling(2, '500', 4))).toEqual({
      price: { now: '500', list: '700' },
      stock: { now: 4, list: 9 },
    });
    expect(suggestionOf(selling(2, '700', 9))).toBeNull();
    expect(suggestionOf(selling(2, null, null))).toEqual({
      price: { now: null, list: '700' },
      stock: null,
    });
    expect(suggestionOf(RESULT.rows[3] as ResultRow)).toBeNull();
    expect(suggestionOf(row(1))).toBeNull();
  });

  it('encodes bytes as base64 in chunks and keeps unknown codes general', () => {
    const bytes = new Uint8Array(100_000).fill(65);
    expect(atob(toBase64(bytes))).toHaveLength(100_000);
    expect(failureKey('file.formula-cell')).toBe('file-formula-cell');
    expect(failureKey('surprise')).toBe('other');
    expect(changeSetNoticeKey('assistant.change-set-empty')).toBe('assistant-change-set-empty');
    expect(changeSetNoticeKey('x')).toBe('other');
  });
});

describe('the price list page', () => {
  it('needs the GST statement and some content before it reads', () => {
    mount();
    expect(readButton().hasAttribute('disabled')).toBe(true);
    paste('SKU\tPrice\nA\t7');
    expect(readButton().hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByLabelText('These prices include GST'));
    expect(readButton().hasAttribute('disabled')).toBe(false);
  });

  it('sends the pasted table with a new conversation id and the CSRF token', async () => {
    callApi.mockResolvedValue(ok(RESULT));
    mount();
    paste('SKU\tPrice\nA\t7');
    fireEvent.click(screen.getByLabelText('These prices include GST'));
    fireEvent.click(readButton());
    await screen.findByRole('heading', { name: 'Price list result' });
    const [method, path, body, csrf] = callApi.mock.calls[0] as [
      string,
      string,
      Record<string, unknown>,
      string,
    ];
    expect([method, path, csrf]).toEqual([
      'POST',
      'assistant/own/seller-assistant/price-lists',
      'csrf-1',
    ]);
    expect(body).toMatchObject({
      source: 'text',
      text: 'SKU\tPrice\nA\t7',
      pricesIncludeTax: true,
    });
    expect(body.conversationId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('shows the counts, the values now beside the list, and the skipped rows', async () => {
    callApi.mockResolvedValue(ok(RESULT));
    mount();
    paste('x');
    fireEvent.click(screen.getByLabelText('These prices include GST'));
    fireEvent.click(readButton());
    await screen.findByText('2 suggestions are ready');
    expect(screen.getByText('Check the columns')).toBeTruthy();
    expect(screen.getByText('Price $5.00 → $7.00')).toBeTruthy();
    expect(screen.getByText('Stock 4 → 9')).toBeTruthy();
    expect(screen.getByText('Several sizes. Change them on the Offer page.')).toBeTruthy();
    expect(screen.getByText('Not one of your categories')).toBeTruthy();
    expect(screen.getByText('1 row was skipped')).toBeTruthy();
    expect(screen.getByText("Line 6: the price can't be read")).toBeTruthy();
    // Chips: only statuses that occur.
    const chips = screen.getByRole('group', { name: 'Show rows by match' });
    expect(within(chips).getByRole('button', { name: 'Matched · 1' })).toBeTruthy();
    expect(within(chips).queryByRole('button', { name: /Likely/ })).toBeNull();
    fireEvent.click(within(chips).getByRole('button', { name: 'Matched · 1' }));
    expect(screen.queryByText('Not one of your categories')).toBeNull();
  });

  it("discards the suggestions with the seller's own call", async () => {
    callApi.mockResolvedValueOnce(ok(RESULT)).mockResolvedValueOnce(ok(null));
    mount();
    paste('x');
    fireEvent.click(screen.getByLabelText('These prices include GST'));
    fireEvent.click(readButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Discard them' }));
    await screen.findByText('The suggestions were discarded.');
    expect(callApi.mock.calls[1]).toEqual([
      'DELETE',
      `assistant/own/seller-assistant/change-sets/${RESULT.changeSet?.id}`,
      undefined,
      'csrf-1',
    ]);
  });

  it('says why the list was refused, with the wait for a throttle', async () => {
    callApi.mockResolvedValue({
      ok: false,
      failure: { status: 429, code: 'request.throttled', details: { retryAfterSeconds: 90 } },
    });
    mount();
    paste('x');
    fireEvent.click(screen.getByLabelText('These prices include GST'));
    fireEvent.click(readButton());
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain(
        'You have read a lot of lists. Try again in 90 seconds.',
      ),
    );
    expect(screen.getByLabelText<HTMLTextAreaElement>('Paste your list').value).toBe('x');
  });

  it('refuses a file over the limit before sending it', () => {
    mount(10);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const big = new File([new Uint8Array(11)], 'list.csv');
    fireEvent.change(input, { target: { files: [big] } });
    expect(screen.getByText('That file is over 5 MB.')).toBeTruthy();
    expect(callApi).not.toHaveBeenCalled();
  });
});
