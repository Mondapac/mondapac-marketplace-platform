// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { SellerTermsCard } from './seller-terms-card.tsx';
import type { SellerTermsState } from './seller-terms-types.ts';

afterEach(cleanup);
const show = (view: SellerTermsState | null, now = Date.parse('2027-01-10T00:00:00Z')) =>
  render(
    <NextIntlClientProvider locale="en-AU" timeZone="UTC" messages={messages}>
      <SellerTermsCard view={view} now={now} />
    </NextIntlClientProvider>,
  );
const request = {
  versionNo: 4,
  askedAt: '2027-01-01T00:00:00Z',
  dueAt: '2027-01-31T14:00:00Z',
  timeZone: 'Australia/Brisbane',
  stops: true,
  told: true,
};

describe('the new Seller terms of a seller', () => {
  it('names the last day in the zone of the seller, and what follows', () => {
    show({ state: 'asked', request, accepted: null });
    expect(screen.getByText('Waiting for the seller')).toBeTruthy();
    expect(screen.getByText(/^Asked to accept version 4 on/)).toBeTruthy();
    expect(screen.getByText(/31 Jan 2027.*buyers can't buy/)).toBeTruthy();
    cleanup();
    show({ state: 'asked', request: { ...request, stops: false }, accepted: null });
    expect(screen.getByText(/31 Jan 2027.*Nothing stops/)).toBeTruthy();
    cleanup();
    const late = Date.parse(request.dueAt);
    show({ state: 'asked', request: { ...request, stops: false }, accepted: null }, late);
    expect(screen.getByText(/^The last day was 31 Jan 2027.*Its sales go on/)).toBeTruthy();
    expect(screen.queryByText(/has not gone out/)).toBeNull();
    cleanup();
    show({ state: 'asked', request: { ...request, told: false }, accepted: null });
    expect(screen.getByText(/has not gone out yet.*sales do not stop/)).toBeTruthy();
    cleanup();
    show({ state: 'asked', request: { ...request, told: false }, accepted: null }, late);
    expect(screen.getByText(/^The last day was 31 Jan 2027.*Sales go on/)).toBeTruthy();
  });

  it('says that sales have stopped, and what the seller accepted before', () => {
    show({
      state: 'stopped',
      request,
      accepted: { versionNo: 3, at: '2026-06-01T00:00:00Z' },
    });
    expect(screen.getByText('Sales stopped')).toBeTruthy();
    expect(screen.getByText(/^Buyers can't buy from this seller/)).toBeTruthy();
    expect(screen.getByText(/^Accepted version 3 on/)).toBeTruthy();
  });

  it('says that nothing is asked, or that it could not be read', () => {
    show({ state: 'none', request: null, accepted: null });
    expect(screen.getByText('Nothing asked')).toBeTruthy();
    cleanup();
    show(null);
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});
