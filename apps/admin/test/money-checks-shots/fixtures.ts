import type { DifferenceDetail, DifferenceRow, MoneyCheck } from '../../src/money-checks/types.ts';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const today = new Date();
const at = (minutes: number) =>
  new Date(today.getTime() - 3_600_000 + minutes * 60_000).toISOString();

const check = (name: string, over: Partial<MoneyCheck> = {}): MoneyCheck => ({
  check: name,
  state: 'ran',
  reason: null,
  lastRunAt: at(1),
  daysMissing: 0,
  daysLost: 0,
  truncated: false,
  openCount: 0,
  openAmounts: [],
  ...over,
});

export const checks: readonly MoneyCheck[] = [
  check('buyer-payments'),
  check('refunds', { openCount: 1, openAmounts: [{ amountMinor: '2250', currency: 'AUD' }] }),
  check('seller-transfers', {
    openCount: 3,
    openAmounts: [{ amountMinor: '184030', currency: 'AUD' }],
  }),
  check('stripe-fees', { state: 'days-missing', daysMissing: 2, openCount: 2, openAmounts: null }),
  check('seller-ledger'),
  check('store-credit', {
    state: 'not-run',
    reason: 'books-unavailable',
    lastRunAt: '2026-12-25T17:12:00.000Z',
  }),
  check('commission-rewards'),
];

const row = (n: number, over: Partial<DifferenceRow>): DifferenceRow => ({
  differenceId: id(n),
  check: 'seller-transfers',
  kind: 'only-here',
  status: 'open',
  subjectType: 'payout',
  subjectRef: id(500 + n),
  providerRef: 'tr_1QxYzAbCdEfGhIjKlMnOpQrS',
  orderId: null,
  seller: { sellerId: id(300), storeName: 'Cedar Lane Halal Meats' },
  ours: { amountMinor: '84030', currency: 'AUD', state: 'paid' },
  other: null,
  amount: { amountMinor: '84030', currency: 'AUD' },
  firstDay: '2026-12-25',
  lastDay: '2026-12-26',
  foundAt: '2026-12-26T17:11:00.000Z',
  lastFoundAt: '2026-12-26T17:11:00.000Z',
  clearedAt: null,
  closedAt: null,
  closeReason: null,
  actions: ['open', 'close'],
  ...over,
});

export const differences: readonly DifferenceRow[] = [
  row(1, {}),
  row(2, {
    check: 'refunds',
    kind: 'only-at-stripe',
    subjectType: 'stripe-object',
    subjectRef: 're_1QxYzAbCdEfGhIjKlMnOpQrS',
    providerRef: 're_1QxYzAbCdEfGhIjKlMnOpQrS',
    seller: null,
    amount: { amountMinor: '2250', currency: 'AUD' },
  }),
  row(3, {
    kind: 'payout-amount',
    seller: {
      sellerId: id(301),
      storeName: 'Sunnybank Butchery and Fine Foods of Greater Brisbane',
    },
    amount: { amountMinor: '100000', currency: 'AUD' },
  }),
  row(4, {
    check: 'store-credit',
    kind: 'credit-holds-account',
    subjectType: 'wallet-account',
    providerRef: null,
    seller: null,
    amount: null,
  }),
];

export const detail: DifferenceDetail = {
  ...differences[0]!,
  closedBy: null,
  closedByName: null,
  holds: [
    { holdId: id(41), sellerId: id(300), storeName: 'Cedar Lane Halal Meats', releasedAt: null },
    {
      holdId: id(42),
      sellerId: id(301),
      storeName: null,
      releasedAt: '2026-12-26T20:00:00.000Z',
    },
  ],
};
