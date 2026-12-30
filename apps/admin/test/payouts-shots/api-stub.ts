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
  netted: aud('0'),
  transfer: aud(String(amount)),
  orderCount: i === 2 ? 1 : 4,
  aboveLimit: i === 2,
  aboveLimitReason: null,
}));

const step = (state: string, at: string, over: object = {}) => ({
  state,
  at,
  adminId: null,
  adminName: null,
  outcomeCode: null,
  ...over,
});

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
    accountReadiness: payoutId === id(101) ? 'not-ready' : 'ready',
    lastBankChangeAt: '2026-11-02T03:00:00Z',
    bankChangeKnown: true,
    history: [step('awaiting-approval', payout.createdAt)],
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

const orderRow = (n: number) => {
  const sales = 4200 + n * 1370;
  const refunded = n % 6 === 3;
  const commission = Math.round(sales * 0.15);
  const refunds = refunded ? Math.round(sales * 0.4) : 0;
  const other = n % 9 === 5 ? 250 : 0;
  const unknown = n === 8;
  return {
    sellerOrderId: id(2000 + n),
    orderId: id(3000 + n),
    reference: unknown ? null : `MP-7K${n % 10}D-9QXA-${(n % 3) + 1}`,
    paidAt: `2026-11-${String(28 - (n % 20)).padStart(2, '0')}T0${n % 10}:12:00Z`,
    parts: unknown
      ? null
      : {
          sales: String(sales),
          delivery: n % 4 === 0 ? '0' : '990',
          commission: String(-commission),
          refunds: String(-refunds),
          other: String(-other),
        },
    net: String(sales + (n % 4 === 0 ? 0 : 990) - commission - refunds - other),
    commissionRate: unknown ? null : { minBps: n === 2 ? 750 : 1500, maxBps: 1500 },
    actions: unknown ? [] : ['open-order'],
  };
};
/** The orders of a payout: a page of 25 of 143, with refunds, another line and an unknown one. */
export const payoutOrders = {
  items: Array.from({ length: 25 }, (_, n) => orderRow(n)),
  total: 143,
  page: 1,
  pageSize: 25,
  paging: 'pages',
  hasNext: true,
  currency: 'AUD',
  totals: {
    sales: '412300',
    delivery: '99000',
    commission: '-61845',
    refunds: '-18455',
    other: '-1000',
    net: '430000',
    withoutParts: 1,
  },
  netted: '2000',
  transfer: '428000',
  counts: { all: 143, refunded: 12, other: 4 },
  wholeCounts: { all: 143, refunded: 12, other: 4 },
};

export const splitPayout = detail(id(106)) as PayoutDetail;

/** Payout 00000103 waited for an admin and was paid; 00000104 was approved and not sent in time. */
const approved = { adminId: id(901), adminName: 'Dana Ali' };
const byHand = {
  approvalMode: 'MANUAL',
  approvalReason: 'terms',
  createdAt: '2026-11-13T00:00:00Z',
  slotAt: '2026-11-13T00:00:00Z',
  approval: {
    approvedBy: id(901),
    approvedByName: 'Dana Ali',
    approvedAt: '2026-11-13T02:10:00Z',
    approvedTransfer: aud('367035'),
  },
};
export const historyPayouts: Record<string, PayoutDetail> = {
  '?history': {
    ...detail(id(103)),
    ...byHand,
    history: [
      step('awaiting-approval', '2026-11-13T00:00:00Z'),
      step('approved', '2026-11-13T02:10:00Z', approved),
      step('instructing', '2026-11-13T02:15:00Z'),
      step('instructed', '2026-11-13T02:15:03Z'),
      step('paid', '2026-11-13T02:15:20Z'),
    ],
  } as PayoutDetail,
  '?history-expired': {
    ...detail(id(104)),
    ...byHand,
    state: 'voided',
    outcomeCode: 'voided.approval-expired',
    history: [
      step('awaiting-approval', '2026-11-13T00:00:00Z'),
      step('approved', '2026-11-13T02:10:00Z', approved),
      step('voided', '2026-11-20T00:00:00Z', { outcomeCode: 'voided.approval-expired' }),
    ],
  } as PayoutDetail,
};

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
  if (/^commission-payouts\/admin\/payouts\/[0-9a-f-]+\/orders\?/.test(path)) {
    return Promise.resolve({ ok: true, status: 200, body: payoutOrders });
  }
  const one = /^commission-payouts\/admin\/payouts\/([0-9a-f-]+)$/.exec(path);
  const found = one === null ? null : detail(one[1]!);
  if (found !== null) return Promise.resolve({ ok: true, status: 200, body: found });
  return Promise.resolve({ ok: false, failure: { status: 404, code: 'not-found' } });
}
