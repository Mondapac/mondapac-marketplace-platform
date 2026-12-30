// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PayoutAccountCaseCard } from './payout-account-case-card.tsx';
import type { PayoutAccountCase } from './payout-account-case-types.ts';

afterEach(cleanup);
const show = (view: PayoutAccountCase | null, canSeeHeldMoney = true) => {
  cleanup();
  render(
    <NextIntlClientProvider locale="en-AU" timeZone="UTC" messages={messages}>
      <PayoutAccountCaseCard sellerId="s1" view={view} canSeeHeldMoney={canSeeHeldMoney} />
    </NextIntlClientProvider>,
  );
};
const details = {
  openedAt: '2027-01-01T00:00:00Z',
  dueAt: '2027-01-31T14:00:00Z',
  timeZone: 'Australia/Brisbane',
  ...{ stops: true, pastDue: false, told: true, reviewSince: null },
  reviewAt: '2027-03-02T14:00:00Z',
};

describe('the missing payout account of a seller', () => {
  it('names the last day in the zone of the seller, and what follows', () => {
    show({ state: 'asked', details });
    expect(screen.getByText('Waiting for the seller')).toBeTruthy();
    expect(screen.getByText(/31 Jan 2027.*buyers can't buy/)).toBeTruthy();
    expect(screen.getByText(/still missing on 3 Mar 2027/)).toBeTruthy();
    show({ state: 'asked', details: { ...details, stops: false, reviewAt: null } });
    expect(screen.getByText(/31 Jan 2027.*Nothing stops/)).toBeTruthy();
    expect(screen.queryByText(/review/)).toBeNull();
    show({
      state: 'asked',
      details: { ...details, stops: false, reviewAt: null, pastDue: true },
    });
    expect(screen.getByText(/^The last day was 31 Jan 2027.*Sales go on\.$/)).toBeTruthy();
  });

  it('says why sales go on when the owner was not told, or while Stripe checks', () => {
    show({ state: 'asked', details: { ...details, told: false, pastDue: true } });
    expect(screen.getByText(/because the store owner has not been emailed/)).toBeTruthy();
    expect(screen.getByText(/has not gone out yet/)).toBeTruthy();
    expect(screen.queryByText(/still missing on/)).toBeNull();
    show({ state: 'checking', details: { ...details, reviewAt: null } });
    expect(screen.getByText(/Stripe is checking them/)).toBeTruthy();
  });

  it('leads from the review to the held money, for who may see it', () => {
    const view: PayoutAccountCase = {
      state: 'stopped',
      details: { ...details, pastDue: true, reviewSince: '2027-03-02T14:05:00Z' },
    };
    show(view);
    expect(screen.getByText('Sales stopped')).toBeTruthy();
    expect(screen.getByText(/^In review since/)).toBeTruthy();
    expect(screen.getByRole('link').getAttribute('href')).toBe('/held-money?sellerId=s1');
    show(view, false);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('says that nothing is asked and a hold may stay, or that it could not be read', () => {
    show({ state: 'none', details: null });
    expect(screen.getByText('Nothing asked')).toBeTruthy();
    expect(screen.getByText(/stay on hold until you release them/)).toBeTruthy();
    show(null);
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});
