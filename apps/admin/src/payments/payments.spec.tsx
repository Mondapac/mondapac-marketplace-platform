// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { visibleNavItems } from '@mondapac/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { adminNav } from '../nav.ts';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { AccountDetail } from './account-detail.tsx';
import type { ConnectedAccountDetail, ConnectedAccountRow } from './types.ts';

const call = vi.mocked(callApi);
const row = (over: Partial<ConnectedAccountRow> = {}): ConnectedAccountRow => ({
  sellerId: '0190a000-0000-7000-8000-000000000001',
  sellerName: 'Cedar Lane Halal Meats',
  status: 'enabled',
  ready: true,
  requirementsDue: 0,
  requirementsPastDue: false,
  coolingOffUntil: null,
  payoutsPaused: false,
  closedAt: null,
  lastReadAt: '2026-10-13T01:00:00.000Z',
  createdAt: '2026-10-01T00:00:00.000Z',
  ...over,
});
const wrap = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);

beforeEach(() => call.mockReset());
afterEach(cleanup);

const NONE = {
  followUp: false,
  reports: false,
  close: false,
  sellers: false,
  payouts: false,
  heldMoney: false,
};

describe('connected account detail', () => {
  const detail = (over: Partial<ConnectedAccountDetail> = {}): ConnectedAccountDetail => ({
    ...row({ requirementsDue: 1, requirementsPastDue: true }),
    ...{ accountNumber: 1, closedAt: null, closable: true },
    changes: [
      {
        id: '0190b000-0000-7000-8000-000000000001',
        report: null,
        detectedAt: '2026-10-13T01:00:00.000Z',
        kind: 'updated',
      },
      {
        id: '0190b000-0000-7000-8000-000000000002',
        report: null,
        detectedAt: '2026-10-01T01:00:00.000Z',
        kind: 'initial',
      },
    ],
    ...over,
  });

  it('shows the fields and the change history', () => {
    render(wrap(<AccountDetail account={detail()} csrfToken="c" access={NONE} />));
    expect(screen.getByRole('heading', { name: 'Cedar Lane Halal Meats' })).toBeTruthy();
    expect(screen.getByText('Requirements past due')).toBeTruthy();
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items[0]).toContain('Bank account updated');
    expect(items[1]).toContain('First bank account added');
  });

  it('says when the check finds the account closed at Stripe', async () => {
    const closedAt = '2026-12-31T00:00:00Z';
    const gone = detail({ status: 'rejected', closedAt, closable: false });
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { outcome: 'checked', bankCompared: false, account: gone },
    });
    const access = { followUp: true, reports: true, close: true };
    render(
      wrap(
        <AccountDetail
          account={detail({ status: 'restricted', ready: false })}
          csrfToken="c"
          access={{ ...access, sellers: false, payouts: false, heldMoney: false }}
        />,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
    expect(await screen.findByText(/^Closed at Stripe on /)).toBeTruthy();
    // The state reads as in the seller panel and takes the focus; what Stripe wanted is gone.
    const state = screen.getByText('Closed');
    await waitFor(() => expect(document.activeElement?.contains(state)).toBe(true));
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.queryByText('Rejected')).toBeNull();
    expect(screen.queryByText('Requirements past due')).toBeNull();
  });

  it('checks the account now, shows what it read and says so', async () => {
    const ready = detail({ status: 'enabled', ready: true, requirementsDue: 0 });
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { outcome: 'checked', bankCompared: true, account: ready },
    });
    const access = {
      followUp: true,
      reports: true,
      close: false,
      sellers: true,
      payouts: true,
      heldMoney: true,
    };
    render(
      wrap(
        <AccountDetail
          account={detail({ status: 'restricted', ready: false })}
          csrfToken="c"
          access={access}
        />,
      ),
    );
    const id = encodeURIComponent(ready.sellerId);
    expect(
      within(screen.getByRole('navigation', { name: 'Links of this seller' }))
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([
      `/sellers/${id}`,
      `/payouts?sellerId=${id}&status=all`,
      `/held-money?sellerId=${id}`,
    ]);
    expect(screen.getByRole('button', { name: 'Remind seller' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
    expect(await screen.findByText('Enabled')).toBeTruthy();
    // Nothing is left for the seller to do.
    expect(screen.queryByRole('button', { name: 'Remind seller' })).toBeNull();
    expect(call).toHaveBeenCalledWith(
      'POST',
      `payments/admin/connected-accounts/${id}/check`,
      undefined,
      'c',
    );
  });

  it('says so when nothing changed', () => {
    render(
      wrap(
        <AccountDetail
          account={detail({ changes: [], sellerName: null })}
          csrfToken="c"
          access={NONE}
        />,
      ),
    );
    expect(screen.getByText('No changes recorded.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Unnamed seller' })).toBeTruthy();
  });
});

describe('connected accounts nav', () => {
  it('shows the entry only with the view key', () => {
    const ids = (keys: string[]) => visibleNavItems(adminNav, new Set(keys)).map((item) => item.id);
    expect(ids([])).not.toContain('payout-accounts');
    expect(ids(['payments.connected-account.view'])).toContain('payout-accounts');
  });
});
