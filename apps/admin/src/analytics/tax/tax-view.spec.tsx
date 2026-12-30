// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const replace = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, refresh: vi.fn() }) }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import {
  AFTER_FIGURES,
  NOT_CLAIMED_FIGURES,
  OWN_FIGURES,
  REFUND_FIGURES,
  SELLER_TOTALS,
  TAX_REPORT,
  WAITING_FIGURES,
} from './fixture.ts';
import { TaxView } from './tax-view.tsx';
import type { OwnTax, SellerTaxRow, TaxReport, TaxReportResult, TaxSelection } from './types.ts';

const call = vi.mocked(callApi);
const ok = (over: Partial<TaxReport> = {}): TaxReportResult => ({
  kind: 'ok',
  value: { ...TAX_REPORT, ...over },
});
const own = (over: Partial<OwnTax>) => ok({ own: { ...TAX_REPORT.own, ...over } });
const EVERY = { sellers: true, export: true, settings: true };

function show(
  result: TaxReportResult,
  {
    keys = {},
    asked = null,
  }: { readonly keys?: Partial<typeof EVERY>; readonly asked?: TaxSelection | null } = {},
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <TaxView
        title="Tax"
        asked={asked}
        result={result}
        today="2026-12-27"
        zone="Australia/Brisbane"
        keys={{ sellers: false, export: false, settings: false, ...keys }}
        csrfToken="csrf-1"
        accountId="acc"
        marketId="AU"
        paging="pages"
      />
    </NextIntlClientProvider>,
  );
}
const card = (name: string) => within(screen.getByRole('region', { name }));
const OWN = 'Mondapac’s GST';
const SELLERS = 'Sellers’ GST';
const cells = (row: string) =>
  within(screen.getByRole('row', { name: new RegExp(`^${row}`) }))
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

const row = (over: Partial<SellerTaxRow>): SellerTaxRow => ({
  ...SELLER_TOTALS,
  id: 's1:registered',
  sellerId: 's1',
  name: 'Al Noor Butchery',
  status: 'registered',
  ...over,
});
const ROWS = [
  row({}),
  row({
    id: 's2:not-registered',
    name: 'Bilal Bakes',
    status: 'not-registered',
    known: 'not-registered',
  }),
  row({ id: 's3:unknown', name: null, status: 'unknown', known: 'unknown' }),
  row({ id: 's4:registered', name: 'Cedar Lane', withoutTax: 2, known: 'partial' }),
];

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.matchMedia = ((query: string) => ({
    matches: query.includes('min-width'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  call.mockImplementation((_method, path) =>
    Promise.resolve({
      ok: true,
      status: 200,
      body: path.endsWith('sellers/list')
        ? { items: ROWS, total: 4, page: 1, pageSize: 25, paging: 'pages', hasNext: false }
        : { items: [], canShare: false },
    } as never),
  );
});
afterEach(cleanup);

describe('Mondapac’s own GST', () => {
  it('is a table by row with what is left to pay, said to be an estimate', () => {
    show(ok());
    const own = card(OWN);
    expect(own.getByText(/^Owed by Mondapac · 1 Oct.+27 Dec 2026$/)).toBeTruthy();
    expect(own.getByText(/^Registered for GST since 1 July 2026/)).toBeTruthy();
    expect(cells('Commission')).toEqual(['$61,200.00', '$6,120.00']);
    expect(cells('Courier invoices')).toEqual(['−$31,200.00', '−$3,120.00']);
    expect(cells('GST to pay')).toEqual(['', '$4,120.40']);
    expect(own.getByText(/^Estimate from platform records only\. .*Not a BAS/)).toBeTruthy();
    expect(own.queryByText(/incomplete/)).toBeNull();
  });

  it('says a refund in words, what waits, and that the totals are not all', () => {
    show(own({ figures: REFUND_FIGURES }));
    const part = card(OWN);
    expect(part.getByText(/GST counted from 1 Nov 2026 to 27 Dec 2026/)).toBeTruthy();
    expect(cells('GST refund due so far \\(incomplete\\)')).toEqual(['', '$60.00']);
    expect(part.getByText('3 records have no saved GST.')).toBeTruthy();
    expect(part.getByText('The card fees of 2 orders are not known yet.')).toBeTruthy();
  });

  it('says which costs have GST that is not claimed back', () => {
    show(own({ figures: NOT_CLAIMED_FIGURES }));
    const hint =
      '2 records are counted in full, with any GST in them, because that GST is not claimed back.';
    expect(card(OWN).getByText(hint)).toBeTruthy();
    expect(cells('Card and dispute fees')).toEqual(['−$7,555.80', '−$359.80']);
    expect(card(OWN).queryByText(/incomplete/)).toBeNull();
    cleanup();
    show(own({ figures: { ...NOT_CLAIMED_FIGURES, notClaimedInOtherCurrencies: 1 } }));
    expect(
      card(OWN).getByText(/^1 cost in another currency is left out of the amounts/),
    ).toBeTruthy();
  });

  it('says whether refunds are off the income', () => {
    const income = {
      days: { from: '2025-12-28', to: '2026-12-27' },
      ...{ income: '5000000', refunded: '1200', limit: '7500000', state: 'below' as const },
    };
    const report = (refundsTakenOff: boolean) =>
      own({ status: 'not-registered', figures: null, income: { ...income, refundsTakenOff } });
    show(report(true));
    expect(card(OWN).getByText(/\$12\.00 was refunded and is taken off\./)).toBeTruthy();
    cleanup();
    show(report(false));
    expect(card(OWN).getByText(/\$12\.00 was refunded and is not taken off\./)).toBeTruthy();
  });

  it('says no amount to pay while a side is not known, and what was charged unregistered', () => {
    show(own({ figures: WAITING_FIGURES }));
    const part = card(OWN);
    expect(cells('Courier invoices')).toEqual(['Unknown', 'Waiting for tax adviser']);
    expect(cells('GST to pay')).toEqual(['', 'Unknown']);
    expect(part.getByText('2 items are waiting for the tax adviser.')).toBeTruthy();
    expect(part.getByText(/^GST of \$12\.50 was charged on deliveries while/)).toBeTruthy();
    expect(part.queryByText('$0.00')).toBeNull();
    expect(part.queryByText(/refund due/)).toBeNull();
  });

  it('has no total while every row waits', () => {
    show(
      own({
        figures: {
          ...OWN_FIGURES,
          rows: OWN_FIGURES.rows.map((r) => ({
            ...r,
            net: null,
            tax: null,
            waitsForAdviser: true,
          })),
          totals: null,
          incomplete: true,
          waiting: 4,
        },
      }),
    );
    expect(card(OWN).getAllByText('Waiting for tax adviser')).toHaveLength(4);
    expect(screen.queryByRole('row', { name: /GST to pay/ })).toBeNull();
    expect(card(OWN).queryByText('GST collected')).toBeNull();
  });

  it('shows no figure without a status, and the way to Tax settings to whom may open it', () => {
    const unknown = own({ status: 'unknown', history: null, figures: null });
    show(unknown, { keys: { settings: true } });
    expect(card(OWN).getByText('Mondapac’s GST status is not set')).toBeTruthy();
    expect(card(OWN).getByRole('link', { name: 'Open Tax settings' }).getAttribute('href')).toBe(
      '/settings/tax',
    );
    expect(card(OWN).queryByText(/\$/)).toBeNull();
    cleanup();
    show(unknown);
    expect(card(OWN).queryByRole('link')).toBeNull();
  });

  it.each([
    ['below', null],
    ['near', 'Close to the $75,000.00 GST limit. Talk to your tax adviser.'],
    ['over', 'Over the $75,000.00 GST limit. Talk to your tax adviser.'],
  ] as const)('shows the income of 12 months while not registered: %s', (state, warning) => {
    show(
      own({
        status: 'not-registered',
        figures: null,
        income: {
          days: { from: '2025-12-28', to: '2026-12-27' },
          income: '6120000',
          refunded: '0',
          refundsTakenOff: false,
          limit: '7500000',
          state,
        },
      }),
    );
    const part = card(OWN);
    expect(part.getByText('$61,200.00 of $75,000.00 in the last 12 months')).toBeTruthy();
    expect(part.queryByRole('table')).toBeNull();
    if (warning === null) expect(part.queryByText(/Talk to your tax adviser/)).toBeNull();
    else expect(part.getByText(warning)).toBeTruthy();
    expect(
      part.getByText(/is recorded as not registered for GST, so no GST is counted/),
    ).toBeTruthy();
    expect(part.getByText(/Your tax adviser confirms which income counts/)).toBeTruthy();
  });

  it('adds the refunds of registered orders, or only the tax charged, to that income', () => {
    const income = {
      days: { from: '2025-12-28', to: '2026-12-27' },
      ...{ income: '6120000', refunded: '0', refundsTakenOff: false, limit: null, state: null },
    };
    show(own({ status: 'not-registered', income, figures: AFTER_FIGURES }));
    expect(card(OWN).getByText('$61,200.00 in the last 12 months')).toBeTruthy();
    expect(cells('GST refund due')).toEqual(['', '$20.00']);
    expect(card(OWN).queryByText(/so no GST is counted here/)).toBeNull();
    cleanup();
    const rows = OWN_FIGURES.rows.map((r) => ({ ...r, net: '0', tax: '0' }));
    const figures = { ...AFTER_FIGURES, rows, deliveryTaxWhileNotRegistered: '900' };
    show(own({ status: 'not-registered', income, figures }));
    expect(card(OWN).getByText(/^GST of \$9\.00 was charged/)).toBeTruthy();
    expect(card(OWN).queryByRole('table')).toBeNull();
  });

  it.each(['running', 'failed'] as const)('hides both reports while history is %s', (history) => {
    show(
      ok({
        own: { ...TAX_REPORT.own, history, figures: null },
        sellers: { history, totals: null },
      }),
      { keys: EVERY },
    );
    expect(screen.queryByText(/\$/)).toBeNull();
    expect(screen.getAllByText(/^(Older|Some older) orders/)).toHaveLength(2);
    expect(call).not.toHaveBeenCalled();
    // There is nothing to put in a file.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Export' }).disabled).toBe(true);
  });
});

describe('the sellers’ GST', () => {
  it('is totals alone without the key of the sellers, and reads no names', () => {
    show(ok());
    const part = card(SELLERS);
    expect(
      part.getByText(/^Owed by each seller, not by Mondapac · 1 Oct.+27 Dec 2026$/),
    ).toBeTruthy();
    expect(part.getByText('$34,360.00')).toBeTruthy();
    expect(part.getByText('You don’t have access to the figures of each seller.')).toBeTruthy();
    expect(part.getByText(/Not a BAS and not tax advice/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('never shows a tax that is not known as an amount', () => {
    show(ok({ sellers: { history: 'complete', totals: { ...SELLER_TOTALS, known: 'unknown' } } }));
    expect(card(SELLERS).getAllByText('Unknown')).toHaveLength(3);
  });

  it('lists the sellers by POST for the shown days, each with its own status', async () => {
    show(ok(), { keys: EVERY });
    const first = await screen.findByRole('row', { name: /Al Noor Butchery/ });
    expect(first.textContent).toContain('$34,360.00');
    expect(screen.getByRole('row', { name: /Bilal Bakes/ }).textContent).toContain(
      'Not applicable',
    );
    expect(screen.getByRole('row', { name: /Name not available/ }).textContent).toContain(
      'Unknown',
    );
    const list = call.mock.calls.filter(([, path]) => path.endsWith('sellers/list'));
    expect(list[0]).toEqual([
      'POST',
      'reporting/admin/tax-report/sellers/list',
      expect.objectContaining({ period: 'quarter', view: 'all', sort: 'sales' }),
      expect.anything(),
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Not registered' }));
    await waitFor(() =>
      expect(call.mock.calls.at(-1)?.[2]).toMatchObject({ view: 'not-registered' }),
    );
  });

  it('marks the GST of a seller of which some was not saved', async () => {
    show(ok(), { keys: EVERY });
    const partial = await screen.findByRole('row', { name: /Cedar Lane/ });
    expect(within(partial).getAllByText('So far (incomplete)')).toHaveLength(3);
    const complete = screen.getByRole('row', { name: /Al Noor Butchery/ });
    expect(within(complete).queryByText('So far (incomplete)')).toBeNull();
  });

  it('opens the list on the sellers without a saved GST from the tile that counts them', async () => {
    const totals = { ...SELLER_TOTALS, known: 'partial', withoutTax: 14 } as const;
    show(ok({ sellers: { history: 'complete', totals } }), { keys: EVERY });
    await screen.findByRole('row', { name: /Al Noor Butchery/ });
    fireEvent.click(screen.getByRole('button', { name: 'Show these sellers' }));
    await waitFor(() =>
      expect(call.mock.calls.at(-1)?.[2]).toMatchObject({ taxRecord: 'missing' }),
    );
    cleanup();
    show(ok({ sellers: { history: 'complete', totals } }));
    expect(screen.queryByRole('button', { name: 'Show these sellers' })).toBeNull();
  });

  it('asks for the days of a custom range', async () => {
    show(ok({ period: { id: 'custom', from: '2026-11-01', to: '2026-11-30' } }), { keys: EVERY });
    await screen.findByRole('row', { name: /Al Noor Butchery/ });
    expect(call.mock.calls.find(([, path]) => path.endsWith('sellers/list'))?.[2]).toMatchObject({
      period: 'custom',
      from: '2026-11-01',
      to: '2026-11-30',
    });
  });
});

describe('the period and the export', () => {
  it('shows the period the API chose, and opens another in the address', () => {
    show(ok());
    const chosen = screen.getByRole<HTMLInputElement>('radio', { name: 'This quarter' });
    expect(chosen.checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Last month' }));
    expect(replace).toHaveBeenCalledWith('/analytics/tax?period=last-month', { scroll: false });
  });

  it('has no export without its key', () => {
    show(ok(), { keys: { sellers: true } });
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
  });

  it('says why there is no report: a refused range, no access, a failure', () => {
    show(
      { kind: 'invalid', fields: [{ path: 'from', code: 'after-to' }] },
      { asked: { id: 'custom', from: '2026-12-01', to: '2026-11-01' } },
    );
    expect(screen.getByText(/^Choose a period of up to 13 months/)).toBeTruthy();
    cleanup();
    show({ kind: 'denied' });
    expect(screen.getByText(messages.analytics['no-access'])).toBeTruthy();
    cleanup();
    show({ kind: 'error' });
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
