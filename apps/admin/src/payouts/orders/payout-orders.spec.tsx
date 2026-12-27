// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { PayoutOrders } from './payout-orders.tsx';
import type { PayoutOrder, PayoutOrdersAnswer } from './types.ts';

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const PAYOUT = id(1);
const PATH = `commission-payouts/admin/payouts/${PAYOUT}/orders`;

// Two Market fixtures: Australia (AUD) and a synthetic one with a currency without decimals.
const AU = { market: 'AU', locale: 'en-AU', zone: 'Australia/Brisbane', currency: 'AUD' } as const;
const ZZ = { market: 'ZZ', locale: 'en-US', zone: 'Asia/Tokyo', currency: 'JPY' } as const;

const order = (n: number, over: Partial<PayoutOrder> = {}): PayoutOrder => ({
  sellerOrderId: id(100 + n),
  orderId: id(200 + n),
  reference: `MP-7K3D-9QXA-${n}`,
  paidAt: '2026-10-20T01:00:00.000Z',
  parts: { sales: '10000', delivery: '990', commission: '-1500', refunds: '0', other: '0' },
  net: '9490',
  commissionRate: { minBps: 1500, maxBps: 1500 },
  actions: ['open-order'],
  ...over,
});
const answerOf = (
  items: PayoutOrder[],
  currency: string,
  over: Partial<PayoutOrdersAnswer> = {},
): PayoutOrdersAnswer => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 25,
  paging: 'pages',
  hasNext: false,
  currency,
  totals: {
    sales: '35000',
    delivery: '1980',
    commission: '-4980',
    refunds: '0',
    other: '0',
    net: '33000',
    withoutParts: 0,
  },
  netted: '2000',
  transfer: '31000',
  counts: { all: 3, refunded: 1, other: 0 },
  wholeCounts: { all: 3, refunded: 1, other: 0 },
  ...over,
});
/** Every read but the list itself (saved filters) answers nothing. */
function serve(answer: PayoutOrdersAnswer) {
  call.mockImplementation((_method: string, path: string) =>
    Promise.resolve(
      path.startsWith(`${PATH}?`)
        ? { ok: true as const, status: 200, body: answer }
        : { ok: false as const, failure: { status: 503, code: 'unavailable' } },
    ),
  );
}
const lastQuery = () => {
  const asked = call.mock.calls.filter(([, path]) => path.startsWith(`${PATH}?`));
  return Object.fromEntries(new URL(`http://x/${asked.at(-1)?.[1]}`).searchParams);
};
function mount(fx: typeof AU | typeof ZZ = AU) {
  return render(
    <NextIntlClientProvider locale={fx.locale} timeZone={fx.zone} messages={messages}>
      <PayoutOrders
        payoutId={PAYOUT}
        currency={fx.currency}
        paging="pages"
        zone={fx.zone}
        accountId={id(9)}
        marketId={fx.market}
        csrfToken="csrf-1"
      />
    </NextIntlClientProvider>,
  );
}
const totals = () => screen.getByRole('region', { name: 'Totals of the whole payout' });

beforeEach(() => {
  call.mockReset();
  window.localStorage.clear();
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('orders of a payout', () => {
  it('shows what each order gave, with the rate stored with it and a link to the order', async () => {
    serve(answerOf([order(1)], 'AUD'));
    mount();
    const link = await screen.findByRole('link', { name: 'MP-7K3D-9QXA-1' });
    expect(link.getAttribute('href')).toBe(`/orders/${id(201)}`);
    const row = within(link.closest('tr')!);
    for (const text of ['$100.00', '$9.90', '15%', '$94.90']) {
      expect(row.getByText(text)).toBeTruthy();
    }
    // A charge has its minus before the currency sign.
    expect(row.getByText(/−.*\$15\.00/)).toBeTruthy();
  });

  it('closes with the totals of the whole payout, down to the transfer', async () => {
    serve(answerOf([order(1)], 'AUD'));
    mount();
    await screen.findByRole('link', { name: 'MP-7K3D-9QXA-1' });
    const sums = within(totals());
    expect(sums.getByText('$330.00')).toBeTruthy();
    expect(sums.getByText('Kept against what the seller owes')).toBeTruthy();
    expect(sums.getByText(/−.*\$20\.00/)).toBeTruthy();
    expect(sums.getByText('$310.00')).toBeTruthy();
    // No line for sums that are zero, and no note when every order has its parts.
    expect(sums.queryByText('Other')).toBeNull();
    expect(sums.queryByText(/show only their net/)).toBeNull();
  });

  it('writes amounts in the currency of the payout, whatever the Market', async () => {
    serve(answerOf([order(1)], 'JPY'));
    mount(ZZ);
    await screen.findByRole('link', { name: 'MP-7K3D-9QXA-1' });
    expect(screen.getByText('¥10,000')).toBeTruthy();
    expect(within(totals()).getByText('¥31,000')).toBeTruthy();
  });

  it('says what is not known instead of showing zeros', async () => {
    const unknown = order(2, {
      reference: null,
      orderId: null,
      parts: null,
      commissionRate: null,
      actions: [],
    });
    serve(
      answerOf([unknown], 'AUD', {
        totals: { ...answerOf([], 'AUD').totals, withoutParts: 1 },
      }),
    );
    mount();
    const name = await screen.findByText('Seller order 00000102');
    expect(name.closest('a')).toBeNull();
    const row = within(name.closest('tr')!);
    expect(row.getAllByText('Not known')).toHaveLength(5);
    expect(row.getByText('$94.90')).toBeTruthy();
    expect(row.queryByRole('button', { name: /^Actions for/ })).toBeNull();
    expect(within(totals()).getByText(/1 order shows only its net amount/)).toBeTruthy();
  });

  it('shows two rates as a range, and other lines under the net', async () => {
    serve(
      answerOf(
        [
          order(1, {
            commissionRate: { minBps: 750, maxBps: 1500 },
            parts: { ...order(1).parts!, other: '-500' },
          }),
        ],
        'AUD',
      ),
    );
    mount();
    expect(await screen.findByText('7.5% to 15%')).toBeTruthy();
    expect(screen.getByText(/Includes other: .*−.*\$5\.00/)).toBeTruthy();
  });

  it('has a tab for the orders with refunds, with the counts of the whole payout', async () => {
    serve(answerOf([order(1)], 'AUD'));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'With refunds (1)' }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ view: 'refunded', page: '1' }));
    expect(screen.getByRole('button', { name: 'All (3)' })).toBeTruthy();
  });

  it('sends the amount filter in minor units of the payout currency', async () => {
    serve(answerOf([order(1)], 'AUD'));
    mount();
    await screen.findByRole('link', { name: 'MP-7K3D-9QXA-1' });
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(dialog).getByLabelText('Field'), { target: { value: 'minAmount' } });
    fireEvent.change(within(dialog).getByLabelText('Value'), { target: { value: '5000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ minAmount: '5000' }));
  });

  it('counts the tabs for the filter on show, and the whole payout again without it', async () => {
    call.mockImplementation((_method: string, path: string) => {
      const filtered = path.includes('minAmount=');
      return Promise.resolve(
        path.startsWith(`${PATH}?`)
          ? {
              ok: true as const,
              status: 200,
              body: answerOf(
                [order(1)],
                'AUD',
                filtered ? { counts: { all: 2, refunded: 0, other: 0 } } : {},
              ),
            }
          : { ok: false as const, failure: { status: 503, code: 'unavailable' } },
      );
    });
    mount();
    expect(await screen.findByRole('button', { name: 'All (3)' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(dialog).getByLabelText('Field'), { target: { value: 'minAmount' } });
    fireEvent.change(within(dialog).getByLabelText('Value'), { target: { value: '5000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(await screen.findByRole('button', { name: 'All (2)' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Remove filter Net at least/ }));
    expect(await screen.findByRole('button', { name: 'All (3)' })).toBeTruthy();
  });

  it('asks for the largest commission first', async () => {
    serve(answerOf([order(1)], 'AUD'));
    mount();
    await screen.findByRole('link', { name: 'MP-7K3D-9QXA-1' });
    fireEvent.click(screen.getByRole('button', { name: /^Sort/ }));
    const panel = await screen.findByRole('dialog', { name: /^Sort/ });
    fireEvent.click(within(panel).getByRole('radio', { name: 'Commission' }));
    await waitFor(() =>
      expect(lastQuery()).toMatchObject({ sort: 'commission', direction: 'desc' }),
    );
    expect(screen.getByText('Sorted by Commission, Largest first')).toBeTruthy();
  });

  it('says so when the orders cannot be read', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 503, code: 'unavailable' } });
    mount();
    expect(await screen.findByText(/The orders could not be loaded/)).toBeTruthy();
    expect(screen.queryByText('Totals of the whole payout')).toBeNull();
  });
});
