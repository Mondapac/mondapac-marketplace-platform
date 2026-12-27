import type { PayoutDetail } from '../../src/payouts/types.ts';

// The panel's API client, answered from fixtures: the list route and nothing else.
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const stores = [
  'Cedar Lane Halal Meats',
  'Sunnybank Butchery and Fine Foods of Greater Brisbane',
  null,
  'Logan Road Grocer',
  'Mt Gravatt Sweets',
  'Inala Spice House',
];
const states = ['awaiting-approval', 'awaiting-approval', 'approved', 'paid', 'failed', 'not-sent'];
const payouts = Array.from({ length: 25 }, (_, n) => n).map((n) => {
  const i = n % 6;
  const storeName = stores[i]!;
  return {
    payoutId: id(100 + n),
    sellerId: id(300 + i),
    storeName,
    state: states[i]!,
    gross: aud(String(330000 + i * 12345)),
    netted: aud(i === 1 ? '25000' : '0'),
    transfer: aud(String(330000 + i * 12345 - (i === 1 ? 25000 : 0))),
    approvalMode: i < 2 ? 'MANUAL' : 'AUTO',
    approvalReason: i === 0 ? 'first-payout' : i === 1 ? 'terms' : null,
    slotAt: `2026-11-${String(18 + (i % 3)).padStart(2, '0')}T00:00:00Z`,
    outcomeCode: i === 5 ? 'payout-unwound' : null,
    createdAt: `2026-11-${String(10 + i).padStart(2, '0')}T0${n % 10}:30:00Z`,
    stateChangedAt: `2026-11-${String(12 + i).padStart(2, '0')}T05:00:00Z`,
    split: n === 6 ? { partNo: 1, partCount: 3, total: aud('1850000') } : null,
    activeHoldId: i === 2 ? id(900) : null,
    actions:
      i < 2 ? ['open', 'approve', 'place-hold'] : i === 2 ? ['open', 'release-hold'] : ['open'],
  };
});

/** Three transfers for payout 00000106: the last is one order above the limit. */
const parts = [480000, 470000, 900000].map((amount, i) => ({
  payoutId: i === 0 ? id(106) : id(700 + i),
  partNo: i + 1,
  state: i === 0 ? 'awaiting-approval' : 'queued',
  transfer: aud(String(amount)),
  orderCount: i === 2 ? 1 : 4,
  aboveLimit: i === 2,
  aboveLimitReason: null,
}));

/**
 * One payout for the Approve dialog: 00000100 can be approved, 00000101 has an account not ready,
 * 00000106 goes in parts.
 */
function detail(payoutId: string) {
  const payout = payouts.find((p) => p.payoutId === payoutId);
  if (payout === undefined) return null;
  return {
    ...payout,
    approval: null,
    ...(payoutId === id(106) ? { approvalReason: 'above-limit', transfer: aud('480000') } : {}),
    parts: payoutId === id(106) ? parts : [],
    items: [
      { sellerOrderId: id(800), orderId: id(900), reference: 'MP-10482', amount: payout.gross },
    ],
    accountReadiness: payoutId === id(101) ? 'not-ready' : 'ready',
    lastBankChangeAt: '2026-11-02T03:00:00Z',
    bankChangeKnown: true,
    lateTransfer: null,
    limits: {
      perTransfer: aud('500000'),
      todayTotal: aud('1500000'),
      dailyAlertLevel: aud('2000000'),
      transferAboveLimit: false,
      overDailyAlertLevel: false,
    },
  };
}

export const splitPayout = detail(id(106)) as PayoutDetail;

/** Payout 00000105 was given up as not sent, and its transfer went out after all. */
const late = (returned: string, credit: string, accountUnderReview: boolean): PayoutDetail =>
  ({
    ...detail(id(105)),
    lateTransfer: {
      amount: aud('391725'),
      postedAt: '2026-11-19T04:20:00Z',
      returned: aud(returned),
      sellerCredit: aud(credit),
      accountUnderReview,
    },
  }) as PayoutDetail;
export const latePayouts: Record<string, PayoutDetail> = {
  '?late': late('0', '0', false),
  '?late-account': late('0', '0', true),
  '?late-credit': late('391725', '128000', false),
};

export function callApi(_method: string, path: string) {
  if (path.startsWith('commission-payouts/admin/payouts?')) {
    return Promise.resolve({
      ok: true,
      status: 200,
      body: {
        payouts,
        counts: {
          all: 143,
          'awaiting-approval': 2,
          sending: 5,
          paid: 128,
          failed: 6,
          'not-sent': 2,
        },
        total: 143,
        page: 1,
        pageSize: 25,
        nextCursor: null,
        searchCapped: false,
      },
    });
  }
  const one = /^commission-payouts\/admin\/payouts\/([0-9a-f-]+)$/.exec(path);
  const found = one === null ? null : detail(one[1]!);
  if (found !== null) return Promise.resolve({ ok: true, status: 200, body: found });
  return Promise.resolve({ ok: false, failure: { status: 404, code: 'not-found' } });
}
