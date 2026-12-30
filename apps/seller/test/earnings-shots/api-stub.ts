// The panel's API client, answered from fixtures: the payout list route and nothing else.
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const statuses = [
  'paid',
  'paid',
  'on-its-way',
  'scheduled',
  'awaiting-approval',
  'failed',
  'not-sent',
  'settled',
];
export const payouts = Array.from({ length: 25 }, (_, n) => {
  const status = statuses[n % statuses.length]!;
  const day = String(28 - (n % 28)).padStart(2, '0');
  return {
    payoutId: id(100 + n),
    status,
    gross: aud(String(330000 + n * 12345)),
    netted: aud(n % 5 === 1 ? '25000' : status === 'settled' ? '40000' : '0'),
    transfer: aud(
      status === 'settled' ? '0' : String(330000 + n * 12345 - (n % 5 === 1 ? 25000 : 0)),
    ),
    slotAt: `2026-11-${day}T00:00:00Z`,
    createdAt: `2026-11-${day}T0${n % 10}:30:00Z`,
    updatedAt: `2026-11-${day}T05:00:00Z`,
    reason: status === 'not-sent' ? 'below-minimum' : null,
    actions: ['open'],
  };
});
export const counts = {
  all: 143,
  scheduled: 4,
  'awaiting-approval': 1,
  'on-its-way': 2,
  paid: 128,
  'not-sent': 3,
  failed: 2,
  settled: 3,
};
export const first = {
  payouts,
  counts,
  total: 143,
  page: 1,
  pageSize: 25,
  nextCursor: null,
};
export const emptyPage = {
  payouts: [],
  counts: {
    ...counts,
    all: 0,
    paid: 0,
    scheduled: 0,
    'awaiting-approval': 0,
    'on-its-way': 0,
    'not-sent': 0,
    failed: 0,
    settled: 0,
  },
  total: 0,
  page: 1,
  pageSize: 25,
  nextCursor: null,
};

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

export const payout = {
  payoutId: id(100),
  status: 'paid',
  gross: aud('430000'),
  netted: aud('2000'),
  transfer: aud('428000'),
  slotAt: '2026-11-28T00:00:00Z',
  createdAt: '2026-11-28T00:30:00Z',
  updatedAt: '2026-11-28T05:00:00Z',
  reason: null,
  orderCount: 143,
  hasTaxInvoice: true,
};

export function callApi(_method: string, path: string) {
  if (path.startsWith('commission-payouts/seller/payouts?')) {
    return Promise.resolve({ ok: true, status: 200, body: first });
  }
  if (/^commission-payouts\/seller\/payouts\/[0-9a-f-]+\/orders\?/.test(path)) {
    return Promise.resolve({ ok: true, status: 200, body: payoutOrders });
  }
  return Promise.resolve({ ok: false, failure: { status: 404, code: 'not-found' } });
}
