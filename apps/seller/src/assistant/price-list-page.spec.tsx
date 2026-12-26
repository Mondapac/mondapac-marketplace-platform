// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import type { ApiResult } from '../api/client.ts';

const callApi = vi.fn<(...args: unknown[]) => Promise<ApiResult<unknown>>>();
vi.mock('../api/client.ts', () => ({ callApi: (...args: unknown[]) => callApi(...args) }));
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

import {
  changeSetNoticeKey,
  failureKey,
  filterRows,
  pageCount,
  pageOf,
  suggestionOf,
  tableText,
  toBase64,
  type PriceListResult,
  type ResultRow,
} from './price-list-logic.ts';
import type { ChangeSetViewBody } from './suggestions-logic.ts';
import { PriceListPage } from './price-list-page.tsx';
import { agree } from '../../test/confirm-question.ts';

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

const SET_ID = RESULT.changeSet?.id ?? '';
const OFFER = '0190a000-0000-7000-8000-0000000000a2';
const VARIANT = '0190a000-0000-7000-8000-0000000000b2';
const SOURCE = '0190a000-0000-7000-8000-0000000000c2';
/** The change set of RESULT: line 2's price 5.00 -> 7.00 and stock 4 -> 9. */
const SET_VIEW: ChangeSetViewBody = {
  id: SET_ID,
  kind: 'price-list',
  state: 'live',
  createdAt: '2026-12-09T10:00:00Z',
  // Far ahead: the page stops staging an expired set.
  expiresAt: '2099-12-09T10:30:00Z',
  rows: [
    {
      rowNo: 1,
      target: { kind: 'offer-price', offerId: OFFER, variantId: VARIANT },
      before: { amount: '500', currency: 'AUD' },
      after: { amount: '700', currency: 'AUD' },
      baseVersion: 3,
      sourceLine: 2,
      used: false,
    },
    {
      rowNo: 2,
      target: { kind: 'offer-stock', offerId: OFFER, variantId: VARIANT, sourceId: SOURCE },
      before: { count: 4 },
      after: { count: 9 },
      baseVersion: 11,
      sourceLine: 2,
      used: false,
    },
  ],
};

type Route = (method: string, path: string, body: unknown) => ApiResult<unknown> | undefined;
/** Answers each call by its route; `extra` goes first, then the read, the set and the preview. */
function routes(extra: Route = () => undefined, preview: 'accepted' | 'held' = 'accepted') {
  callApi.mockImplementation((...args: unknown[]) => Promise.resolve(answer(args)));
  function answer(args: unknown[]): ApiResult<unknown> {
    const [method, path, body] = args as [string, string, unknown];
    const own = extra(method, path, body);
    if (own !== undefined) return own;
    if (method === 'POST' && path.endsWith('/price-lists')) return ok(RESULT);
    if (method === 'GET' && path.includes('/change-sets/')) return ok(SET_VIEW);
    if (method === 'POST' && path === 'pricing/seller/regular-price-previews') {
      const lines = (body as { lines: { offerId: string; variantId: string }[] }).lines;
      return ok({
        lines: lines.map((line) => ({ ...line, outcome: preview, code: null, seriesVersion: 3 })),
      });
    }
    return ok(null);
  }
}
const readList = async () => {
  paste('x');
  fireEvent.click(screen.getByLabelText('These prices include any GST'));
  fireEvent.click(readButton());
  await screen.findByRole('heading', { name: 'Price list result' });
};
const callsOf = (method: string, part: string) =>
  callApi.mock.calls.filter(([m, p]) => m === method && String(p).includes(part));
const mount = (maxFileBytes?: number) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <PriceListPage csrfToken="csrf-1" {...(maxFileBytes === undefined ? {} : { maxFileBytes })} />
    </NextIntlClientProvider>,
  );
const paste = (text: string) =>
  fireEvent.change(screen.getByLabelText('Paste your list'), { target: { value: text } });
const readButton = () => screen.getByRole('button', { name: 'Read the list' });

beforeEach(() => {
  callApi.mockReset();
  // The page asks which features the plan has when it opens; no route answers null (no photo).
  callApi.mockResolvedValue({ ok: true, status: 200, body: null });
});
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
    fireEvent.click(screen.getByLabelText('These prices include any GST'));
    expect(readButton().hasAttribute('disabled')).toBe(false);
  });

  it('sends the pasted table with a new conversation id and the CSRF token', async () => {
    routes();
    mount();
    paste('SKU\tPrice\nA\t7');
    fireEvent.click(screen.getByLabelText('These prices include any GST'));
    fireEvent.click(readButton());
    await screen.findByRole('heading', { name: 'Price list result' });
    const [method, path, body, csrf] = callsOf('POST', 'price-lists')[0] as [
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
    // The set can't be read: the line keeps its plain comparison.
    routes((method) =>
      method === 'GET' ? { ok: false, failure: { status: 404, code: 'x' } } : undefined,
    );
    mount();
    paste('x');
    fireEvent.click(screen.getByLabelText('These prices include any GST'));
    fireEvent.click(readButton());
    await screen.findByText('2 changes are ready to save');
    await screen.findByText(/couldn't be shown/);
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
    routes();
    mount();
    await readList();
    await screen.findByLabelText('New price for line 2');
    fireEvent.click(await screen.findByRole('button', { name: 'Discard them' }));
    await agree('Discard');
    await screen.findByText('The suggestions were discarded.');
    expect(callsOf('DELETE', '/change-sets/')).toEqual([
      ['DELETE', `assistant/own/seller-assistant/change-sets/${SET_ID}`, undefined, 'csrf-1'],
    ]);
    expect(screen.queryByLabelText('New price for line 2')).toBeNull();
  });

  it('puts the suggestions under their line as fields, with what saving would do', async () => {
    routes();
    mount();
    await readList();
    const price = await screen.findByLabelText<HTMLInputElement>('New price for line 2');
    const stock = screen.getByLabelText<HTMLInputElement>('New stock for line 2');
    expect([price.value, stock.value]).toEqual(['7.00', '9']);
    expect(screen.getByText('Price now $5.00')).toBeTruthy();
    expect(screen.getByText('Stock now 4')).toBeTruthy();
    expect(screen.getAllByText('✦ Suggested')).toHaveLength(2);
    expect(await screen.findByText('Goes live when saved')).toBeTruthy();
    expect(callsOf('POST', 'regular-price-previews')[0]?.[2]).toEqual({
      lines: [{ offerId: OFFER, variantId: VARIANT, amount: '700' }],
    });
    expect(screen.getByText('2 suggested')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save 2 changes' })).toBeTruthy();
  });

  it("marks a changed value as the seller's edit and drops one on ✕", async () => {
    routes();
    mount();
    await readList();
    const price = await screen.findByLabelText('New price for line 2');
    fireEvent.change(price, { target: { value: '6.50' } });
    expect(screen.getByText('Changed by you')).toBeTruthy();
    expect(screen.getByText('1 suggested · 1 changed by you')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Drop the stock suggestion for Item 2' }));
    expect(screen.queryByLabelText('New stock for line 2')).toBeNull();
    expect(screen.getByText('Stock suggestion dropped')).toBeTruthy();
    // Focus moves to Undo, and back to the field after Undo.
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Undo'));
    expect(screen.getByRole('button', { name: 'Save 1 change' })).toBeTruthy();
    expect(screen.getByText('1 change is ready to save')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Undo: bring back the stock suggestion for Item 2' }),
    );
    expect(screen.getByLabelText<HTMLInputElement>('New stock for line 2').value).toBe('9');
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText('New stock for line 2')),
    );
  });

  it('saves through the normal price and stock writes at the versions the list was read at', async () => {
    routes(undefined, 'held');
    mount();
    await readList();
    await screen.findByLabelText('New price for line 2');
    callApi.mockClear();
    routes((method, path) => {
      if (method !== 'PUT') return undefined;
      return path.endsWith('/regular-price')
        ? ok({ status: 'pending-review', seriesVersion: 4, recordId: null, effectiveFrom: null })
        : ok({ version: 12 });
    }, 'held');
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 changes' }));
    await screen.findByText('Price saved: $7.00 · waits for review');
    expect(screen.getByText('Stock saved: 9')).toBeTruthy();
    // Nothing is staged any more: the banner says what was saved, not that changes wait.
    expect(screen.getByText('2 changes from your list were saved.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Discard them' })).toBeNull();
    expect(callsOf('PUT', '')).toEqual([
      [
        'PUT',
        `pricing/seller/offers/${OFFER}/variants/${VARIANT}/regular-price`,
        { amount: '700', currency: 'AUD', expectedVersion: 3 },
        'csrf-1',
      ],
      [
        'PUT',
        `inventory/seller/offers/${OFFER}/variants/${VARIANT}/sources/${SOURCE}/stock`,
        { onHand: 9, expectedVersion: 11 },
        'csrf-1',
      ],
    ]);
  });

  it('never overwrites a value changed since the list was read', async () => {
    routes((method, path) => {
      if (method !== 'PUT') return undefined;
      return path.endsWith('/regular-price')
        ? { ok: false, failure: { status: 409, code: 'conflict.stale' } }
        : ok({ version: 12 });
    });
    mount();
    await readList();
    await screen.findByLabelText('New price for line 2');
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 changes' }));
    await screen.findByText(/Changed since the list was read/);
    expect(screen.queryByLabelText('New price for line 2')).toBeNull();
    expect(callsOf('PUT', '')).toHaveLength(2);
  });

  it('stops staging once the set has expired', async () => {
    routes((method, path) =>
      method === 'GET' && path.includes('/change-sets/')
        ? ok({ ...SET_VIEW, expiresAt: '2000-01-01T00:00:00Z' })
        : undefined,
    );
    mount();
    await readList();
    await screen.findByText(/have expired/);
    expect(screen.getByLabelText<HTMLInputElement>('New price for line 2').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();
    expect(callsOf('POST', 'regular-price-previews')).toHaveLength(0);
  });

  it('makes drafts for matched and confirmed likely rows and hands their values to quick entry', async () => {
    const product = (id: string, name: string) => ({
      productId: id,
      productCode: `P-${id}`,
      name,
      brandName: null,
      categoryName: null,
      alreadySelling: false,
    });
    const list: PriceListResult = {
      ...RESULT,
      changeSet: null,
      rows: [
        row(3, { match: { status: 'matched', by: 'barcode', product: product('p1', 'Lamb') } }),
        row(4, { priceMinor: '450', match: { status: 'likely', product: product('p2', 'Sumac') } }),
        row(5, { match: { status: 'likely', product: product('p3', 'Dates') } }),
      ],
      counts: { matched: 1, likely: 2 },
    };
    const made = ['0190a000-0000-7000-8000-0000000000f1', '0190a000-0000-7000-8000-0000000000f2'];
    let next = 0;
    routes((method, path, body) => {
      if (method === 'POST' && path.endsWith('/price-lists')) return ok(list);
      if (path === 'catalog/seller/products/options') return ok({ conditions: ['new'] });
      if (method === 'GET' && path.startsWith('catalog/seller/offers?')) return ok({ items: [] });
      if (method === 'POST' && path === 'catalog/seller/offers') {
        expect(body).toMatchObject({ conditionCode: 'new' });
        return ok({ offerId: made[next++] });
      }
      return undefined;
    });
    mount();
    await readList();
    expect(screen.getByRole('button', { name: 'Sell 1 product' })).toBeTruthy();
    fireEvent.click(screen.getByLabelText('This is my product: Sumac'));
    fireEvent.click(screen.getByRole('button', { name: 'Sell 2 products' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/offers/new?ids=${made.join(',')}`));
    expect(
      callsOf('POST', 'catalog/seller/offers').map(
        (c) => (c[2] as { productId: string }).productId,
      ),
    ).toEqual(['p1', 'p2']);
    const handed = JSON.parse(sessionStorage.getItem('mondapac.price-list.prefill.v1') ?? '{}') as {
      currency: string;
      offers: Record<string, unknown>;
    };
    expect(handed.currency).toBe('AUD');
    expect(handed.offers).toEqual({
      [made[0]!]: { priceMinor: '700', stock: 9 },
      [made[1]!]: { priceMinor: '450', stock: 9 },
    });
    sessionStorage.clear();
  });

  it('keeps the drafts made and their values when some creates are refused', async () => {
    const product = (productId: string, name: string) => ({
      productId,
      productCode: productId.toUpperCase(),
      name,
      brandName: null,
      categoryName: null,
      alreadySelling: false,
    });
    const list: PriceListResult = {
      ...RESULT,
      changeSet: null,
      rows: [
        row(3, { match: { status: 'matched', by: 'barcode', product: product('p1', 'Lamb') } }),
        row(4, {
          priceMinor: '450',
          match: { status: 'matched', by: 'sku', product: product('p2', 'Rice') },
        }),
      ],
      counts: { matched: 2 },
    };
    const first = '0190a000-0000-7000-8000-0000000000f1';
    const second = '0190a000-0000-7000-8000-0000000000f2';
    let refuseRice = true;
    push.mockClear();
    routes((method, path, body) => {
      if (method === 'POST' && path.endsWith('/price-lists')) return ok(list);
      if (path === 'catalog/seller/products/options') return ok({ conditions: ['new'] });
      if (method === 'GET' && path.startsWith('catalog/seller/offers?')) return ok({ items: [] });
      if (method === 'POST' && path === 'catalog/seller/offers') {
        const { productId } = body as { productId: string };
        if (productId === 'p1') return ok({ offerId: first });
        if (refuseRice) return { ok: false, failure: { status: 409, code: 'offer.duplicate' } };
        return ok({ offerId: second });
      }
      return undefined;
    });
    mount();
    await readList();
    fireEvent.click(screen.getByRole('button', { name: 'Sell 2 products' }));
    const open = await screen.findByRole('link', { name: 'Open the 1 draft made' });
    // Even one draft opens in the quick entry table, which types in the list's values.
    expect(open.getAttribute('href')).toBe(`/offers/new?ids=${first}`);
    expect(push).not.toHaveBeenCalled();
    refuseRice = false;
    fireEvent.click(screen.getByRole('button', { name: 'Sell 1 product' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/offers/new?ids=${first},${second}`));
    const handed = JSON.parse(sessionStorage.getItem('mondapac.price-list.prefill.v1') ?? '{}') as {
      offers: Record<string, unknown>;
    };
    expect(Object.keys(handed.offers).sort()).toEqual([first, second]);
    sessionStorage.clear();
  });

  it("puts the rows not on Mondapac into the seller's own product import file", async () => {
    const created: Blob[] = [];
    const createObjectURL = vi.fn((blob: Blob) => {
      created.push(blob);
      return 'blob:x';
    });
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const list = {
      ...RESULT,
      changeSet: null,
      rows: [row(3, { sku: '=cmd', size: '1 kg' })],
      counts: { 'not-on-platform': 1 },
    };
    routes((method, path) =>
      method === 'POST' && path.endsWith('/price-lists')
        ? ok(list)
        : method === 'GET' && path === 'catalog/seller/imports/template'
          ? ok({
              modes: [
                {
                  mode: 'my-products',
                  columns: [
                    { key: 'sku', header: 'Seller SKU', required: true },
                    { key: 'title', header: 'Title', required: true },
                    { key: 'category', header: 'Main category', required: true },
                  ],
                  filename: 'f.csv',
                  csv: '',
                  xlsxFilename: 'f.xlsx',
                  xlsx: '',
                },
              ],
              typesOffered: [],
              limits: { rows: 5000, fileBytes: 1 },
            })
          : undefined,
    );
    mount();
    await readList();
    fireEvent.click(screen.getByRole('button', { name: 'Download the import file (1 row)' }));
    await screen.findByText(/The file is downloaded/);
    expect(await created[0]?.text()).toBe(
      "Seller SKU,Title,Main category\r\n'=cmd,Item 3 1 kg,\r\n",
    );
  });

  it('says why the list was refused, with the wait for a throttle', async () => {
    callApi.mockResolvedValue({
      ok: false,
      failure: { status: 429, code: 'request.throttled', details: { retryAfterSeconds: 90 } },
    });
    mount();
    paste('x');
    fireEvent.click(screen.getByLabelText('These prices include any GST'));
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
    expect(callsOf('POST', 'price-')).toEqual([]);
  });
});

describe('reading a picture or PDF (seller assistant phase 4)', () => {
  const PHOTO = {
    header: ['Name', 'Price'],
    hasHeader: true,
    rows: [
      { line: 2, cells: ['Rice 5 kg', '18'] },
      { line: 3, cells: ['Tahina', '6'] },
    ],
    mediaType: 'image/png',
    pages: 1,
    maxRows: 50,
  };
  const withFeatures = (features: string[], photo: Route = () => undefined) =>
    routes((method, path, body) => {
      if (method === 'GET' && path === 'assistant/own/seller-assistant') {
        return ok({ state: 'available', usage: null, features, retentionDays: 30 });
      }
      if (method === 'POST' && path.endsWith('/price-files')) {
        return photo(method, path, body) ?? ok(PHOTO);
      }
      return undefined;
    });
  const pickPhoto = () => {
    const input = document.querySelector('input[type="file"][accept*="pdf"]') as HTMLInputElement;
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'list.png', {
      type: 'image/png',
    });
    fireEvent.change(input, { target: { files: [file] } });
  };

  it('offers the photo and PDF button only when the plan has the feature', async () => {
    withFeatures(['price-list']);
    mount();
    await waitFor(() => expect(callsOf('GET', 'seller-assistant')).toHaveLength(1));
    expect(screen.queryByText('Read a photo or PDF')).toBeNull();
    cleanup();
    withFeatures(['price-list', 'photo-pdf']);
    mount();
    await screen.findByText('Read a photo or PDF');
  });

  it('needs the GST statement before a file is sent', async () => {
    withFeatures(['price-list', 'photo-pdf']);
    mount();
    await screen.findByText('Read a photo or PDF');
    expect(
      document.querySelector('input[type="file"][accept*="pdf"]')!.hasAttribute('disabled'),
    ).toBe(true);
  });

  it('shows the copied table for checking, then sends the checked text to the reader', async () => {
    withFeatures(['price-list', 'photo-pdf']);
    mount();
    await screen.findByText('Read a photo or PDF');
    fireEvent.click(screen.getByLabelText('These prices include any GST'));
    pickPhoto();
    await screen.findByRole('heading', { name: 'Check the table' });
    expect(screen.getByText('Read by AI')).toBeTruthy();
    const [, , body, csrf] = callsOf('POST', 'price-files')[0] as [
      string,
      string,
      { data: string },
      string,
    ];
    expect(csrf).toBe('csrf-1');
    expect(atob(body.data)).toHaveLength(4);
    // Nothing is matched before the seller says so.
    expect(callsOf('POST', 'price-lists')).toEqual([]);

    fireEvent.change(screen.getByLabelText('Row 2, column 2'), { target: { value: '19' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove row 3' }));
    await agree();
    fireEvent.click(screen.getByRole('button', { name: 'Match these rows' }));
    await screen.findByRole('heading', { name: 'Price list result' });
    const [, , sent] = callsOf('POST', 'price-lists')[0] as [
      string,
      string,
      Record<string, unknown>,
    ];
    expect(sent).toMatchObject({
      source: 'text',
      text: 'Name\tPrice\nRice 5 kg\t19',
      pricesIncludeTax: true,
    });
  });

  it('keeps a cell of tabs or line breaks from splitting a row', () => {
    expect(tableText(['A', 'B'], [['x\ty', 'z\nw']])).toBe('A\tB\nx y\tz w');
  });

  it('says why a file was refused, in words, and stays on the first step', async () => {
    withFeatures(['price-list', 'photo-pdf'], () => ({
      ok: false,
      failure: { status: 422, code: 'file.password-protected' },
    }));
    mount();
    await screen.findByText('Read a photo or PDF');
    fireEvent.click(screen.getByLabelText('These prices include any GST'));
    pickPhoto();
    await screen.findByText('That PDF is password protected. Save a copy without the password.');
    expect(screen.queryByRole('heading', { name: 'Check the table' })).toBeNull();
  });

  it('shows what the reader said when a checked table cannot be matched, and lets the seller fix it', async () => {
    withFeatures(['price-list', 'photo-pdf']);
    mount();
    await screen.findByText('Read a photo or PDF');
    fireEvent.click(screen.getByLabelText('These prices include any GST'));
    pickPhoto();
    await screen.findByRole('heading', { name: 'Check the table' });
    routes((method, path) =>
      method === 'POST' && path.endsWith('/price-lists')
        ? { ok: false, status: 422, failure: { status: 422, code: 'price-list.too-many-rows' } }
        : undefined,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Match these rows' }));
    await screen.findByText('The list has too many rows. Split it and read it in parts.');
    expect(screen.getByRole('heading', { name: 'Check the table' })).toBeTruthy();
  });
});
