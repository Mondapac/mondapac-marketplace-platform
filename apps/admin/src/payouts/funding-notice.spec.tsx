// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const { serverGet } = vi.hoisted(() => ({
  serverGet: vi.fn<(path: string) => Promise<unknown>>(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock('next-intl/server', () => ({
  getLocale: () => Promise.resolve('en-AU'),
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('../server/session.ts', () => ({ requireSession: vi.fn() }));
vi.mock('../server/server-fetch.ts', () => ({ serverGet }));
vi.mock('../server/config.ts', () => ({ panelConfig: () => ({}) }));
vi.mock('../server/bff.ts', () => ({ panelHostFor: () => ({ marketId: 'AU' }) }));
vi.mock('../server/admin-shell.tsx', () => ({
  AdminShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('./payouts-list.tsx', () => ({ PayoutsList: () => <p>the list</p> }));

import PayoutsPage from '../../app/(shell)/payouts/page.tsx';
import { requireSession } from '../server/session.ts';
import type { PayoutFunding } from './types.ts';

const VIEW = 'commission-payouts.payout.view';
const BALANCE = 'commission-payouts.settlement.view';
const PATH = 'commission-payouts/admin/payout-funding';
const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const short: NonNullable<PayoutFunding['check']> = {
  checkedAt: '2026-12-27T00:15:00.000Z',
  current: true,
  outcome: 'short',
  available: aud('120000'),
  pending: aud('450000'),
  needed: aud('310000'),
  waiting: aud('190000'),
  waitingCount: 2,
  missing: aud('190000'),
  aboveLimit: null,
};

async function show(keys: string[], funding: unknown) {
  vi.mocked(requireSession).mockResolvedValue({
    kind: 'ok',
    session: {
      permissionKeys: keys,
      csrfToken: 'csrf',
      accountId: 'a1',
      timezone: null,
      marketTimezone: 'Australia/Brisbane',
    },
  } as never);
  serverGet.mockImplementation((path) =>
    Promise.resolve(path === PATH ? funding : { kind: 'failed' }),
  );
  const page = await PayoutsPage({ searchParams: Promise.resolve({}) });
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {page}
    </NextIntlClientProvider>,
  );
  expect(screen.getByText('the list')).toBeTruthy();
}
const found = (check: PayoutFunding['check']) => ({ kind: 'ok', body: { check } });
const page = () => document.body.textContent ?? '';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('payouts that wait for money in Stripe', () => {
  it('says how many wait and what is there, needed and on the way', async () => {
    await show([VIEW, BALANCE], found(short));
    expect(page()).toContain('2 payouts are waiting for money in Stripe: $1,900.00');
    expect(page()).toContain(
      '$1,200.00 available, $3,100.00 needed for all payouts due, $4,500.00 not yet available.',
    );
    expect(page()).toContain('10:15');
    expect(page()).not.toContain('Tell the technical team');
  });

  it('says what must be added, and names a payout approved above the limit', async () => {
    const payoutId = '01990000-0000-7000-8000-0000abcd1234';
    await show(
      [VIEW, BALANCE],
      found({ ...short, aboveLimit: { payoutId, amount: aud('150000'), count: 1 } }),
    );
    expect(page()).toContain('At least $1,900.00 more must be available in Stripe');
    expect(page()).toContain('above the limit per transfer waits: ABCD1234, $1,500.00.');
    expect(page()).toContain('Smaller payouts can go first');
    expect(screen.getByRole('link', { name: 'ABCD1234' }).getAttribute('href')).toBe(
      `/payouts/${payoutId}`,
    );
  });

  it('names no amount to add when it is not known', async () => {
    await show([VIEW, BALANCE], found({ ...short, missing: null }));
    expect(page()).not.toContain('must be available');
    expect(page()).not.toContain('above the limit');
  });

  it('says that the balance could not be read, and never shows it as zero', async () => {
    await show(
      [VIEW, BALANCE],
      found({
        ...short,
        outcome: 'unreadable',
        available: null,
        pending: null,
        waitingCount: 1,
        aboveLimit: {
          payoutId: '01990000-0000-7000-8000-0000abcd1234',
          amount: aud('150000'),
          count: 1,
        },
      }),
    );
    expect(page()).toContain('Stripe balance could not be read. 1 payout is waiting');
    // Whether that payout still waits is not known either.
    expect(page()).not.toContain('above the limit');
    expect(page()).toContain('Nothing is sent until the balance can be read.');
    expect(page()).toContain('The next try is within 15 minutes.');
    expect(page()).not.toContain('$0');
    expect(page()).not.toContain('available,');
  });

  it('says when the last check is old', async () => {
    await show(
      [VIEW, BALANCE],
      found({ ...short, current: false, outcome: 'unreadable', available: null, pending: null }),
    );
    expect(page()).toContain('There has been no new check since then.');
    expect(page()).not.toContain('The next try'); // Nobody knows that there will be one.
  });

  it.each([
    ['every payout can go', found({ ...short, outcome: 'enough', waitingCount: 0 })],
    ['no run has checked yet', found(null)],
    ['it cannot be loaded', { kind: 'failed' }],
  ])('shows nothing when %s', async (_name, answer) => {
    await show([VIEW, BALANCE], answer);
    expect(page()).not.toContain('Stripe');
  });

  it('is not asked for an admin who may not see settlements', async () => {
    await show([VIEW], found(short));
    expect(page()).not.toContain('Stripe');
    expect(serverGet).not.toHaveBeenCalledWith(PATH);
  });
});
