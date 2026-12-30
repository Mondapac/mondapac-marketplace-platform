// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toast, Toaster } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
const save = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('@mondapac/ui', async (original) => ({ ...(await original<object>()), saveFile: save }));

import { callApi } from '../api/client.ts';
import { MonthEndDetailView } from './month-end-detail.tsx';
import { MonthEndListView } from './month-end-list.tsx';
import type {
  MonthEndDetail,
  MonthEndKeys,
  MonthEndList,
  MonthEndRow,
  MonthEndVersion,
} from './types.ts';

// Accounting > Month end (accounting 3.2): what a month says, who may create and download, and the file.

const call = vi.mocked(callApi);
const ALL: MonthEndKeys = { create: true, download: true };
const VIEW: MonthEndKeys = { create: false, download: false };
const props = { zone: 'Australia/Brisbane', csrfToken: 'csrf-1' };

const version = (over: Partial<MonthEndVersion> = {}): MonthEndVersion => ({
  version: 1,
  madeAt: '2026-12-04T02:00:00.000Z',
  byAdmin: false,
  incomplete: false,
  bytes: 4096,
  purgedAt: null,
  ...over,
});
const row = (over: Partial<MonthEndRow> = {}): MonthEndRow => ({
  month: '2026-11',
  latest: version(),
  lastRequest: null,
  highlights: [
    { line: 'sales.goods', unit: 'money', currency: 'AUD', value: '123450' },
    { line: 'seller-balances.closing', unit: 'money', currency: 'AUD', value: '-5000' },
  ],
  ...over,
});
const list = (months: MonthEndRow[], over: Partial<MonthEndList> = {}): MonthEndList => ({
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  year: 2026,
  years: [2026],
  months,
  ...over,
});
const detail = (over: Partial<MonthEndDetail> = {}): MonthEndDetail => ({
  month: '2026-11',
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  lastRequest: null,
  versions: [version()],
  lines: [
    { line: 'sales.goods', unit: 'money', currency: 'AUD', value: '123450' },
    { line: 'sales.goods', unit: 'money', currency: 'JPY', value: '500' },
    { line: 'sales.store-orders', unit: 'count', currency: '', value: '1200' },
    { line: 'payment-fees.tax', unit: 'money', currency: 'AUD', value: null },
    { line: 'seller-balances.closing', unit: 'money', currency: 'AUD', value: '-5000' },
    { line: 'later-part.new-line', unit: 'count', currency: '', value: '3' },
  ],
  changes: null,
  ...over,
});
const request = (state: string, failure: string | null = null) => ({
  state,
  requestedAt: '2026-12-05T01:00:00.000Z',
  finishedAt: state === 'waiting' ? null : '2026-12-05T02:00:00.000Z',
  failure,
});
const show = (body: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {body}
      <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
    </NextIntlClientProvider>,
  );
const showList = (months: MonthEndRow[], keys = ALL, over: Partial<MonthEndList> = {}) =>
  show(<MonthEndListView list={list(months, over)} keys={keys} {...props} />);
const showDetail = (over: Partial<MonthEndDetail> = {}, keys = ALL) =>
  show(<MonthEndDetailView detail={detail(over)} keys={keys} {...props} />);
const button = (name: string | RegExp) => screen.queryByRole('button', { name });
const said = (text: string | RegExp) => screen.findAllByText(text);

beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  cleanup();
  toast.dismiss();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Month end: the months of a year', () => {
  it('shows each month with its state, figures and version, and links to it', () => {
    showList([row(), row({ month: '2026-10', latest: null, highlights: [] })]);
    const link = screen.getByRole('link', { name: 'November 2026' });
    expect(link.getAttribute('href')).toBe('/month-end/2026-11');
    const first = within(link.closest('tr')!);
    expect(first.getByText('Ready')).toBeTruthy();
    expect(first.getByText('$1,234.50')).toBeTruthy();
    expect(first.getByText(/^[-−]\$50\.00$/)).toBeTruthy();
    expect(first.getByText('Version 1')).toBeTruthy();
    expect(button('Download version 1 of November 2026')).toBeTruthy();
    const second = within(screen.getByRole('link', { name: 'October 2026' }).closest('tr')!);
    expect(second.getByText('No package')).toBeTruthy();
    expect(second.getByRole('button', { name: 'Create package: October 2026' })).toBeTruthy();
    // One year only: nothing to choose.
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('gives no button without the keys, and none to create while one is being made', () => {
    showList([row(), row({ month: '2026-10', latest: null })], VIEW);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    cleanup();
    showList([row({ latest: null, lastRequest: request('waiting') })]);
    expect(screen.getByText('Being made')).toBeTruthy();
    // It stays, so that the focus is not lost, and does nothing.
    const create = button('Create package: November 2026')!;
    expect(create.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(create);
    expect(call).not.toHaveBeenCalled();
  });

  it('opens another year, and says when there is no month yet', () => {
    showList([row()], ALL, { years: [2026, 2025] });
    fireEvent.change(screen.getByRole('combobox', { name: 'Year' }), { target: { value: '2025' } });
    expect(router.push).toHaveBeenCalledWith('/month-end?year=2025');
    cleanup();
    showList([], ALL, { years: [] });
    expect(screen.getByText('No month to show yet')).toBeTruthy();
  });
});

describe('Month end: creating a package', () => {
  it('asks for the month once, says it is being made and reads the page again', async () => {
    call.mockResolvedValue({ ok: true, status: 202, body: { created: true } } as never);
    showDetail({ versions: [], lines: [] });
    expect(screen.getByText('No package yet')).toBeTruthy();
    const create = button('Create package')!;
    fireEvent.click(create);
    fireEvent.click(create);
    await said('The package is being made. This takes a minute or two.');
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(
      'POST',
      'reporting/admin/month-ends/2026-11/packages',
      {},
      'csrf-1',
    );
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    [403, 'auth.forbidden', 'Your role cannot create month end packages.'],
    [409, 'month-end.not-open', /^This month cannot have a package/],
    [409, 'month-end.just-made', /Try again in 5 minutes/],
    [503, 'access.unavailable', 'The package could not be requested. Try again.'],
  ])('says why it did not work (%s)', async (status, code, text) => {
    call.mockResolvedValue({
      ok: false,
      failure: { status, code, details: { fields: [] } },
    } as never);
    showDetail();
    fireEvent.click(button('Create again')!);
    await said(text);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('looks again while a package is being made, and gives up after five minutes', () => {
    vi.useFakeTimers();
    showDetail({ lastRequest: request('waiting') });
    expect(button('Create again')!.getAttribute('aria-disabled')).toBe('true');
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(router.refresh).toHaveBeenCalledTimes(2);
    act(() => {
      vi.advanceTimersByTime(3_600_000);
    });
    expect(router.refresh).toHaveBeenCalledTimes(30);
  });
});

describe('Month end: one month', () => {
  it('says not known instead of 0, names a second currency and shows a line it has no words for', () => {
    showDetail();
    const fees = screen.getByText('Tax in the fees, as far as Stripe stated it').parentElement!;
    expect(within(fees).getByText('Not known')).toBeTruthy();
    expect(screen.getByText('Goods sold, with tax (JPY)')).toBeTruthy();
    expect(screen.getByText('1,200')).toBeTruthy();
    expect(screen.getByText('later-part')).toBeTruthy();
    expect(screen.getByText('new-line')).toBeTruthy();
    expect(screen.getByText(/It is not the amount we can pay out now/)).toBeTruthy();
  });

  it('shows what changed since the version before, also where only rows changed', () => {
    showDetail({
      versions: [version({ version: 2, byAdmin: true }), version()],
      changes: {
        lines: [
          {
            line: 'refunds.amount',
            unit: 'money',
            currency: 'AUD',
            wasThere: false,
            isThere: true,
            before: null,
            after: '1000',
            difference: '1000',
          },
        ],
        parts: ['refunds', 'payouts'],
      },
    });
    const table = screen.getByRole('table', { name: 'Changed since version 1' });
    const cells = within(table)
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
    // A line that was not in the version before is a dash there, not "Not known".
    expect(cells.join('|')).toContain('-|');
    expect(within(table).getAllByText('$10.00').length).toBeGreaterThan(0);
    expect(within(table).queryByText('Not known')).toBeNull();
    expect(
      screen.getByText('In these parts the totals are the same, but single rows changed: Payouts.'),
    ).toBeTruthy();
  });

  it.each([
    [request('failed', 'later-reason'), /^Something went wrong/],
    [request('unchanged'), /^We looked again on .*since version 1/],
  ])('says how the last request ended', (lastRequest, text) => {
    showDetail({ lastRequest });
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('links to the money checks when two books do not agree', () => {
    showDetail({ lastRequest: request('failed', 'not-tied') });
    expect(screen.getByText(/^Two of our books do not agree/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Money checks' }).getAttribute('href')).toBe(
      '/money-checks',
    );
  });

  it('says so when a version was made only because the older file was lost', () => {
    showDetail({
      versions: [version({ version: 2 }), version()],
      changes: { lines: [], parts: [] },
    });
    expect(screen.getByText(/^No figure changed\./)).toBeTruthy();
  });

  it('says when a month is not complete, and offers no file that was deleted', () => {
    showDetail({ versions: [version({ incomplete: true, purgedAt: '2033-12-04T02:00:00.000Z' })] });
    expect(screen.getByText('Files deleted')).toBeTruthy();
    expect(screen.getByText(/^This month is not complete yet/)).toBeTruthy();
    expect(screen.getByText(/^Deleted /)).toBeTruthy();
    expect(button(/^Download/)).toBeNull();
  });
});

describe('Month end: the file', () => {
  const answer = (status: number, headers: Record<string, string>) => {
    const fetching = vi.fn(() => Promise.resolve(new Response('zip', { status, headers })));
    vi.stubGlobal('fetch', fetching);
    return fetching;
  };

  it('saves the zip of the version under the name the server gives', async () => {
    const fetching = answer(200, {
      'content-type': 'application/zip',
      'content-disposition': 'attachment; filename="mondapac-au-2026-11-v1.zip"',
    });
    showDetail();
    fireEvent.click(button('Download version 1')!);
    await said('The package was downloaded.');
    expect(fetching).toHaveBeenCalledWith(
      '/api/reporting/admin/month-ends/2026-11/packages/1/file',
      expect.objectContaining({ cache: 'no-store' }),
    );
    expect(save).toHaveBeenCalledWith(expect.any(Blob), 'mondapac-au-2026-11-v1.zip');
  });

  it.each([
    [200, 'text/html', 'The file could not be downloaded. Try again.'],
    [403, 'application/json', 'Your role cannot download month end packages.'],
    [409, 'application/json', /^This file is not the one we saved/],
    [410, 'application/json', /^This file was deleted/],
    [503, 'application/json', 'The file could not be downloaded. Try again.'],
  ])('saves nothing when the answer is not the file (%s %s)', async (status, type, text) => {
    answer(status, { 'content-type': type });
    showDetail();
    fireEvent.click(button('Download')!);
    await said(text);
    await waitFor(() => expect(save).not.toHaveBeenCalled());
  });
});
