// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

import { SellerHealthCard } from './health-card.tsx';
import type { SellerHealthRead } from './health-types.ts';

const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const scored: SellerHealthRead = {
  sellerId: SELLER,
  current: {
    day: '2026-11-10',
    kind: 'scored',
    band: 'at-risk',
    score: 58,
    lowestMetric: 'late-ready',
    formulaVersion: '1',
    computedAt: '2026-11-11T02:00:00Z',
    orders: 40,
    metrics: [
      { metric: 'late-ready', kind: 'scored', band: 'at-risk', score: 58 },
      { metric: 'customer-rating', kind: 'scored', band: 'healthy', score: 90 },
      { metric: 'reports', kind: 'no-data' },
      { metric: 'unknown-metric', kind: 'no-data' },
    ],
  },
  trend: [
    { day: '2026-11-09', kind: 'scored', score: 70 },
    { day: '2026-11-10', kind: 'scored', score: 58 },
  ],
};
const mount = (initial: SellerHealthRead) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SellerHealthCard initial={initial} />
    </NextIntlClientProvider>,
  );

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('SellerHealthCard', () => {
  it('shows the band with the score, the lowest measure and the known metrics only', () => {
    mount(scored);
    expect(screen.getAllByText('At risk · 58')).toHaveLength(2);
    expect(screen.getByText(/pulling the score down most is Orders ready late/)).toBeTruthy();
    expect(screen.getByText('Healthy · 90')).toBeTruthy();
    expect(screen.getByText('Reports')).toBeTruthy();
    expect(screen.queryByText('unknown-metric')).toBeNull();
    expect(screen.getByText(/From 70 to 58 over 2 days/)).toBeTruthy();
  });

  it('says so when no night has measured the seller', () => {
    mount({ sellerId: SELLER, current: null, trend: [] });
    expect(screen.getByText('No night has measured this seller yet.')).toBeTruthy();
  });
});
