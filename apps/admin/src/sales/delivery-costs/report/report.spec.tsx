// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en.json';

const { replace, refresh } = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, refresh }),
  usePathname: () => '/analytics/delivery-costs',
}));

import type { KpiSelection } from '../../../dashboard/kpi-range.ts';
import { axisMajor, rangeLabel, signedMinor } from './report-format.ts';
import { deliveriesHref, reportHref, viewOf } from './report-href.ts';
import { EMPTY_REPORT, FIRST_REPORT, INVOICED_REPORT, REPORT } from './report.fixture.ts';
import { ReportView } from './report-view.tsx';
import type { DeliveryReport, ReportSource } from './report-types.ts';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const show = (
  source: ReportSource,
  extra: {
    selection?: KpiSelection;
    canExport?: boolean;
    canOpenOrders?: boolean;
    canOpenRows?: boolean;
  } = {},
) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ReportView
        title="Delivery costs"
        source={source}
        selection={extra.selection ?? { id: '30d' }}
        today="2026-12-23"
        zone="Australia/Brisbane"
        canExport={extra.canExport ?? true}
        canOpenOrders={extra.canOpenOrders ?? true}
        canOpenRows={extra.canOpenRows ?? extra.canOpenOrders ?? true}
        above={<p>above the report</p>}
      />
    </NextIntlClientProvider>,
  );
const DAYS = '&paidFrom=2026-11-24&paidTo=2026-12-23';
const ok = (value: DeliveryReport): ReportSource => ({ kind: 'ok', value });
const card = (name: string) => screen.getByRole('region', { name });
const textOf = (element: Element) => element.textContent.replace(/\s+/g, ' ');

describe('viewOf', () => {
  const both = { report: true, list: true, invoices: false };
  const SELLER = '0190a000-0000-7000-8000-000000000301';

  const LINK = { kind: 'deliveries', link: { query: {} } };

  it('sends an address of the report to its own page, and only that one', () => {
    expect(viewOf({ tab: 'report', period: '7d' }, both)).toEqual({ kind: 'report' });
    expect(viewOf({}, both)).toEqual(LINK);
    expect(viewOf({ tab: 'nonsense' }, both)).toEqual(LINK);
    expect(viewOf({ period: 'month' }, both)).toEqual(LINK);
  });

  it('opens the list for every link made before the report', () => {
    expect(viewOf({ tab: 'cost-over-cap' }, both)).toEqual({
      kind: 'deliveries',
      link: { query: { tab: 'cost-over-cap' } },
    });
    expect(viewOf({ sellerId: SELLER }, both)).toEqual({
      kind: 'deliveries',
      link: { query: { sellerId: SELLER } },
    });
    expect(viewOf({ tab: 'deliveries' }, both)).toEqual(LINK);
  });

  it.each([
    // held keys, address, what opens
    ['report', undefined, 'report'],
    ['report', 'deliveries', 'report'],
    ['report', 'invoices', 'report'],
    ['list', undefined, 'deliveries'],
    ['list', 'report', 'deliveries'],
    ['list', 'invoices', 'deliveries'],
    ['invoices', undefined, 'invoices'],
    ['invoices', 'report', 'invoices'],
    ['invoices', 'deliveries', 'invoices'],
    ['report list', 'invoices', 'deliveries'],
    ['report invoices', undefined, 'invoices'],
    ['report invoices', 'deliveries', 'invoices'],
    ['report invoices', 'report', 'report'],
    ['list invoices', undefined, 'deliveries'],
    ['list invoices', 'invoices', 'invoices'],
    ['report list invoices', undefined, 'deliveries'],
    ['report list invoices', 'invoices', 'invoices'],
    ['report list invoices', 'report', 'report'],
  ])('with the keys "%s", ?tab=%s opens %s', (held, tab, kind) => {
    const may = {
      report: held.includes('report'),
      list: held.includes('list'),
      invoices: held.includes('invoices'),
    };
    expect(viewOf({ tab }, may)?.kind).toBe(kind);
  });

  it('opens nothing without a key', () => {
    expect(viewOf({ tab: 'report' }, { report: false, list: false, invoices: false })).toBeNull();
  });

  it('writes addresses it reads back, the period with them', () => {
    const custom = { id: 'custom', from: '2026-11-01', to: '2026-11-30' } as const;
    expect(reportHref(custom)).toBe(
      '/analytics/delivery-costs?period=custom&from=2026-11-01&to=2026-11-30',
    );
    expect(deliveriesHref({ id: '7d' })).toBe('/delivery-costs?tab=deliveries&period=7d');
  });
});

describe('report formats', () => {
  it('signs both sides of zero, in the currency of the report', () => {
    expect(signedMinor('29300', 'AUD', 'en-AU')).toBe('+$293.00');
    expect(signedMinor('-114850', 'AUD', 'en-AU')).toBe('−$1,148.50');
    expect(signedMinor('0', 'AUD', 'en-AU')).toBe('$0.00');
    // A Market whose currency has no minor digits.
    expect(signedMinor('-1200', 'JPY', 'en-AU')).toMatch(/^−JPY\s1,200$/);
    expect(signedMinor('12.5', 'AUD', 'en-AU')).toBe('-');
    expect(axisMajor(300, 'AUD', 'en-AU')).toBe('$300');
    expect(axisMajor(1200, 'AUD', 'en-AU')).toBe('$1.2K');
  });

  it('names one day alone, and the years only when the range crosses one', () => {
    const join = (from: string, to: string) => `${from} to ${to}`;
    const label = (from: string, to: string) => rangeLabel({ from, to }, 'en-AU', join);
    expect(label('2026-12-23', '2026-12-23')).toBe('23 Dec');
    expect(label('2026-11-24', '2026-12-23')).toBe('24 Nov to 23 Dec');
    expect(label('2025-12-24', '2026-01-22')).toBe('24 Dec 2025 to 22 Jan 2026');
  });
});

describe('Delivery cost report', () => {
  it('shows the result, what it is compared with and the figures it is made of', () => {
    const { container } = show(ok(REPORT));
    const cards = [...container.querySelectorAll('[data-kpi-card]')].map(textOf);
    expect(cards).toHaveLength(4);
    expect(cards[0]).toContain('−$1,');
    expect(cards[0]).toContain('−$874.00 in the previous 30 days');
    expect(cards[0]).toContain('without free delivery');
    expect(cards[1]).toContain('+7.7%');
    expect(cards[2]).toContain('for each delivery');
    expect(cards[3]).toContain('137 of 412 deliveries, paid by Mondapac');
    // Up or down is neither good nor bad here.
    expect(cards.slice(1).every((text) => text.includes('no judgement'))).toBe(true);
    expect(screen.getByText('above the report')).toBeTruthy();
  });

  it('counts what is not in the result and says the costs are estimates', () => {
    show(ok(REPORT));
    const note = screen.getByText(/Not in the result/).closest('[role="status"]')!;
    expect(textOf(note)).toBe(
      "Not in the result: 14 waiting for a courier · 3 with an unknown cost. All courier costs are estimates from the courier's quote.",
    );
  });

  it('shows what confirmed courier invoices changed, and what they billed that is in dispute', () => {
    show(ok(INVOICED_REPORT));
    const note = screen.getByText(/Not in the result/).closest('[role="status"]')!;
    expect(textOf(note)).toContain(
      "Courier costs: 268 confirmed by courier invoice, 144 estimated from the courier's quote.",
    );
    expect(textOf(note)).not.toContain('Billed, not counted');
    const bridge = card('Where the result comes from');
    expect(textOf(bridge)).toContain('Billed, not counted: $38.40 in 3 disputed charges.');
    const rows = within(bridge).getAllByRole('listitem').map(textOf);
    expect(rows).toContain(
      'Invoice differs from estimate−$12.40Couriers billed more than the estimate',
    );
    expect(textOf(card('Biggest losses'))).toContain(
      'Free delivery, invoice differs from estimate',
    );
  });

  it('names disputed charges also when no delivery has a result', () => {
    show(ok({ ...EMPTY_REPORT, billedNotCounted: { charges: 1, amount: '1380' } }));
    expect(screen.getByText(/Billed, not counted: \$13\.80 in 1 disputed charge\./)).toBeTruthy();
  });

  it('says there was nothing before in place of a zero to compare with', () => {
    const { container } = show(ok(FIRST_REPORT));
    const cards = [...container.querySelectorAll('[data-kpi-card]')].map(textOf);
    expect(cards[0]).toContain('No deliveries in the previous 30 days');
    expect(cards[1]).toContain('n/a');
    expect(cards[1]).not.toContain('+7.7%');
  });

  it('draws paid and cost by day and reads them as a table', () => {
    show(ok(REPORT));
    const daily = card('Paid and cost by day');
    expect(textOf(daily)).toContain('24 Nov to 23 Dec · Incl. GST, by payment day');
    fireEvent.click(within(daily).getByRole('button', { name: 'View as table' }));
    const table = within(daily).getByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(31);
    expect(within(table).getByRole('columnheader', { name: 'Courier cost' })).toBeTruthy();
    expect(textOf(within(table).getAllByRole('row')[1]!)).toContain('$128.00');
  });

  it('explains the result row by row, with the side in words', () => {
    show(ok(REPORT));
    const bridge = card('Where the result comes from');
    const rows = within(bridge).getAllByRole('listitem').map(textOf);
    expect(rows[0]).toMatch(/^Margin on courier price\+\$.*charged above the quote$/);
    expect(rows[1]).toContain('Free delivery−$1,441.50');
    expect(rows[3]).toContain('Booked courier cost more than the quote');
    expect(bridge.querySelectorAll('[data-bridge-bar="gain"]')).toHaveLength(1);
  });

  it('turns the line of a row with its sign and keeps a row it does not know', () => {
    show(
      ok({
        ...REPORT,
        bridge: [
          { row: 'margin', amount: '-500' },
          { row: 'courier-changed', amount: '300' },
          { row: 'a-later-row', amount: '-100' },
        ],
      }),
    );
    const rows = within(card('Where the result comes from')).getAllByRole('listitem').map(textOf);
    expect(rows).toEqual([
      'Margin on courier price−$5.00The quote was above what buyers are charged',
      'Courier changed+$3.00Booked courier cost less than the quote',
      'Other−$1.00',
    ]);
  });

  it('breaks the figures down four ways, always with the total', () => {
    show(ok(REPORT));
    const table = () => within(card('Breakdown')).getByRole('table');
    const names = () =>
      within(table())
        .getAllByRole('rowheader')
        .map((cell) => cell.textContent);
    expect(names()).toEqual(['Mondapac Drive', 'Uber Direct', 'Zoom2u', 'Not known', 'Total']);
    fireEvent.click(screen.getByRole('radio', { name: 'State' }));
    expect(names()).toEqual(['QLD', 'NSW', 'Total']);
    fireEvent.click(screen.getByRole('radio', { name: 'Method' }));
    expect(names()).toEqual(['Instant delivery', 'Same-day delivery', 'Total']);
    fireEvent.click(screen.getByRole('radio', { name: 'Store' }));
    expect(names()).toEqual(['Saffron House', 'Unnamed store', '7 other stores', 'Total']);
    expect(textOf(within(table()).getAllByRole('row').at(-1)!)).toContain('412');
  });

  it('lists why delivery was free and the biggest losses, each with its order', () => {
    show(ok(REPORT));
    expect(textOf(card('Free delivery by reason'))).toContain(
      'Order over the free delivery amount$1,126.50',
    );
    const losses = card('Biggest losses');
    expect(textOf(losses)).toContain('Free delivery, courier changed');
    expect(within(losses).getByRole('link', { name: 'MP-7K3D-9Q1A-1' }).getAttribute('href')).toBe(
      `/orders/${REPORT.biggestLosses[0]!.orderId}`,
    );
    expect(within(losses).getByRole('link', { name: 'View deliveries' }).getAttribute('href')).toBe(
      `/delivery-costs?tab=loss${DAYS}&sort=result&direction=asc&period=30d`,
    );
  });

  it('links to no order and no list without the orders key', () => {
    show(ok(REPORT), { canOpenOrders: false });
    expect(screen.queryAllByRole('link')).toEqual([]);
  });

  it('opens the days, and no figure, without the costs key', () => {
    show(ok(REPORT), { canOpenRows: false });
    expect(screen.getByRole('link', { name: 'View deliveries' }).getAttribute('href')).toBe(
      `/delivery-costs?tab=all${DAYS}&period=30d`,
    );
    expect(within(card('Breakdown')).queryAllByRole('link')).toEqual([]);
    expect(within(card('Free delivery by reason')).queryAllByRole('link')).toEqual([]);
  });

  it('opens the rows behind each figure, on the days of the report', () => {
    show(ok(REPORT));
    const to = (scope: HTMLElement, name: string | RegExp) =>
      within(scope).getByRole('link', { name }).getAttribute('href');
    const rows = (query: string) => `/delivery-costs?tab=all&${query}${DAYS}&period=30d`;
    const note = screen.getByText(/Not in the result/).closest<HTMLElement>('[role="status"]')!;
    expect(to(note, '14 waiting for a courier')).toBe(rows('costStatus=waiting'));
    expect(to(note, '3 with an unknown cost')).toBe(rows('costStatus=unknown'));
    const breakdown = card('Breakdown');
    expect(to(breakdown, /: Uber Direct$/)).toBe(rows('courier=uber_direct&costStatus=known'));
    expect(to(breakdown, /: Not known$/)).toBe(rows('courier=not-recorded&costStatus=known'));
    expect(to(breakdown, '412 deliveries: Total')).toBe(rows('costStatus=known'));
    fireEvent.click(screen.getByRole('radio', { name: 'State' }));
    expect(to(breakdown, /: QLD$/)).toBe(rows('state=QLD&costStatus=known'));
    fireEvent.click(screen.getByRole('radio', { name: 'Method' }));
    expect(to(breakdown, /: Same-day delivery$/)).toBe(
      rows('deliveryMethod=same_day&costStatus=known'),
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Store' }));
    expect(to(breakdown, /: Saffron House$/)).toContain(
      `costStatus=known&sellerId=${REPORT.breakdowns.stores[0]!.sellerId}`,
    );
    // "7 other stores" has no one filter.
    expect(within(breakdown).queryByRole('link', { name: /other stores/ })).toBeNull();
    expect(to(card('Free delivery by reason'), /^Order over the free delivery amount/)).toBe(
      rows('freeDelivery=threshold&costStatus=known'),
    );
  });

  it('opens one day from the chart and its table', () => {
    show(ok(REPORT));
    const daily = card('Paid and cost by day');
    fireEvent.click(within(daily).getByRole('button', { name: 'View as table' }));
    expect(
      within(daily)
        .getByRole('link', { name: 'View deliveries paid on 24 Nov 2026' })
        .getAttribute('href'),
    ).toBe(
      '/delivery-costs?tab=all&costStatus=known&paidFrom=2026-11-24&paidTo=2026-11-24&period=30d',
    );
  });

  it('gives a code this panel does not know no link', () => {
    const [first] = REPORT.breakdowns.courier;
    show(
      ok({
        ...REPORT,
        freeDelivery: [{ reason: 'birthday', deliveries: 2, amount: '100' }],
        breakdowns: { ...REPORT.breakdowns, courier: [{ ...first!, key: 'pigeon' }] },
      }),
    );
    expect(within(card('Breakdown')).queryByRole('link', { name: /pigeon/ })).toBeNull();
    expect(within(card('Free delivery by reason')).queryAllByRole('link')).toEqual([]);
  });

  it('says so when nothing was lost and no delivery was free', () => {
    show(ok({ ...REPORT, biggestLosses: [], freeDelivery: [] }));
    expect(screen.getByText('No delivery lost money in this period.')).toBeTruthy();
    expect(screen.getByText('No free delivery in this period.')).toBeTruthy();
  });
});

describe('Delivery cost report states', () => {
  it('offers 30 days when the period has no delivery, and shows no zero figures', () => {
    const { container } = show(ok(EMPTY_REPORT), { selection: { id: 'today' } });
    expect(
      screen.getByRole('heading', { name: 'No courier deliveries in this period' }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Show 30 days' }).getAttribute('href')).toBe(
      '/analytics/delivery-costs?period=30d',
    );
    expect(container.querySelector('[data-kpi-card]')).toBeNull();
    cleanup();
    show(ok(EMPTY_REPORT));
    expect(screen.queryByRole('link', { name: 'Show 30 days' })).toBeNull();
  });

  it('says deliveries wait for their cost when none has a result yet', () => {
    show(ok({ ...EMPTY_REPORT, notInResult: { ...EMPTY_REPORT.notInResult, waiting: 2 } }));
    expect(
      screen.getByRole('heading', { name: 'No delivery has a result in this period yet' }),
    ).toBeTruthy();
    expect(screen.getByText(/2 waiting for a courier/)).toBeTruthy();
  });

  it('names the first complete day while older deliveries are added, and only when it matters', () => {
    const history = (finished: boolean, completeFrom: string | null) =>
      ok({ ...REPORT, history: { finished, completeFrom } });
    show(history(false, '2026-11-10'));
    expect(screen.getByText('Older deliveries are still being added')).toBeTruthy();
    expect(screen.getByText(/complete from 10 Nov 2026/)).toBeTruthy();
    cleanup();
    show(history(false, null));
    expect(screen.getByText('Figures can still change until this is done.')).toBeTruthy();
    cleanup();
    // Both periods are after the first complete day.
    show(history(false, '2026-10-25'));
    expect(screen.queryByText('Older deliveries are still being added')).toBeNull();
    cleanup();
    show(history(true, '2026-11-10'));
    expect(screen.queryByText('Older deliveries are still being added')).toBeNull();
  });

  it('keeps the title row and the period when the read failed, and tries again', () => {
    show({ kind: 'error' });
    expect(screen.getByText('above the report')).toBeTruthy();
    expect(screen.getByRole('radio', { name: '30 days' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('leads back from a range that is not accepted', () => {
    show(
      { kind: 'invalid', fields: [{ path: 'from', code: 'after-to' }] },
      { selection: { id: 'custom', from: '2026-12-10', to: '2026-12-01' } },
    );
    expect(screen.getByText('The start day is after the end day.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'go back to 30 days' }).getAttribute('href')).toBe(
      '/analytics/delivery-costs?period=30d',
    );
  });

  it('shows the cards with their names while the report loads', async () => {
    let answer: (value: Awaited<ReportSource>) => void = () => undefined;
    const source = new Promise<Awaited<ReportSource>>((resolve) => {
      answer = resolve;
    });
    await act(async () => {
      show(source);
      await Promise.resolve();
    });
    expect(screen.getByRole('heading', { name: 'Biggest losses' })).toBeTruthy();
    expect(screen.getByText('Loading the delivery cost report')).toBeTruthy();
    expect(screen.getByRole('radio', { name: '7 days' })).toBeTruthy();
    await act(async () => {
      answer({ kind: 'ok', value: REPORT });
      await source;
    });
    expect(screen.getByText(/Not in the result/)).toBeTruthy();
    expect(screen.queryByText('Loading the delivery cost report')).toBeNull();
  });

  it('shows no figures to a session that was refused after all', () => {
    show(null);
    expect(screen.getByText("You don't have access to these figures.")).toBeTruthy();
  });
});

describe('Delivery cost report period and file', () => {
  it('puts another period in the address of the report', () => {
    show(ok(REPORT));
    fireEvent.click(screen.getByRole('radio', { name: '7 days' }));
    expect(replace).toHaveBeenCalledWith('/analytics/delivery-costs?period=7d', {
      scroll: false,
    });
  });

  it('downloads the breakdown on the page, or the days', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', (input: string) => {
      asked.push(input);
      return Promise.resolve(new Response('{}', { status: 503 }));
    });
    show(ok(REPORT));
    fireEvent.click(screen.getByRole('radio', { name: 'Store' }));
    const choose = async (name: RegExp) => {
      fireEvent.click(await screen.findByRole('button', { name: 'Export' }));
      fireEvent.click(await screen.findByRole('menuitem', { name }));
    };
    await choose(/^By store, CSV/);
    await waitFor(() => expect(asked).toHaveLength(1));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Export' }).hasAttribute('disabled')).toBe(false),
    );
    await choose(/^By day, XLSX/);
    await waitFor(() => expect(asked).toHaveLength(2));
    expect(asked[0]).toContain(
      'reporting/admin/delivery-report/export?period=30d&breakdown=store&format=csv',
    );
    expect(asked[1]).toContain('breakdown=day&format=xlsx');
  });

  it('has no Export without the export key', () => {
    show(ok(REPORT), { canExport: false });
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
  });
});
