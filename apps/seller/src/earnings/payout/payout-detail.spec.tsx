// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import type { OwnPayoutDetail } from '../payout-types.ts';
import { PayoutDetailView } from './payout-detail.tsx';

const PAYOUT = '0190a000-0000-7000-8000-0000000000a1';
const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const payout = (over: Partial<OwnPayoutDetail> = {}): OwnPayoutDetail => ({
  payoutId: PAYOUT,
  status: 'paid',
  gross: aud('33000'),
  netted: aud('2000'),
  transfer: aud('31000'),
  slotAt: '2026-10-26T23:00:00.000Z',
  createdAt: '2026-10-26T04:00:00.000Z',
  updatedAt: '2026-10-27T01:00:00.000Z',
  reason: null,
  orderCount: 12,
  ...over,
});
const mount = (view: OwnPayoutDetail) =>
  render(
    // The store's clock, not the Market's.
    <NextIntlClientProvider locale="en-AU" timeZone="Pacific/Auckland" messages={messages}>
      <PayoutDetailView
        payout={view}
        paging="pages"
        accountId="0190a000-0000-7000-8000-0000000000f1"
        marketId="AU"
        csrfToken="csrf-1"
      />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.mocked(callApi).mockResolvedValue({
    ok: false,
    failure: { status: 503, code: 'unavailable' },
  });
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('own payout', () => {
  it('shows what was earned, kept and transferred, on the store clock', () => {
    mount(payout());
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Payout 000000A1');
    expect(screen.getByText('$330.00')).toBeTruthy();
    expect(screen.getByText(/−.*\$20\.00/)).toBeTruthy();
    expect(screen.getByText('$310.00')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText(/27 Oct.*12:00 pm/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Earnings' }).getAttribute('href')).toBe('/earnings');
  });

  it('shows money from earlier payouts as added', () => {
    mount(payout({ netted: aud('-4000'), transfer: aud('37000') }));
    const label = screen.getByText('Added: we owed you this from earlier payouts');
    expect(label.parentElement!.textContent).toMatch(/\$40\.00/);
    expect(label.parentElement!.textContent).not.toMatch(/[-−]/);
    expect(screen.getByText('$370.00')).toBeTruthy();
  });

  it('links to the tax invoice only when there is one', () => {
    mount(payout());
    expect(screen.queryByRole('link', { name: 'Tax invoice' })).toBeNull();
    cleanup();
    mount(payout({ hasTaxInvoice: true }));
    expect(screen.getByRole('link', { name: 'Tax invoice' }).getAttribute('href')).toBe(
      `/earnings/payouts/${PAYOUT}/invoice`,
    );
  });

  it('asks which file before it makes the statement', async () => {
    mount(payout());
    fireEvent.click(screen.getByRole('button', { name: 'Download statement' }));
    const dialog = await screen.findByRole('dialog', { name: 'Download statement' });
    expect(within(dialog).getAllByRole('radio')).toHaveLength(2);
  });
});
