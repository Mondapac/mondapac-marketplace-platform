// The panel's API client, answered from fixtures: the ledger list, the seller search, nothing else.
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const stores = [
  'Cedar Lane Halal Meats',
  'Sunnybank Butchery and Fine Foods of Greater Brisbane',
  null,
  'Logan Road Grocer',
];
const kinds = [
  ['sale', 'credit'],
  ['commission', 'debit'],
  ['shipping', 'credit'],
  ['refund-sale', 'debit'],
  ['refund-commission', 'credit'],
  ['cashback-seller', 'debit'],
  ['kind-of-a-later-release', null],
] as const;
const entries = Array.from({ length: 25 }, (_, n) => {
  const [kind, direction] = kinds[n % kinds.length]!;
  return {
    entryId: id(700 + n),
    sellerId: id(300 + (n % 4)),
    storeName: stores[n % 4]!,
    orderId: id(500 + n),
    orderReference: n % 5 === 4 ? null : `MP-7K3D-9Q${String(n).padStart(2, '0')}`,
    sellerOrderId: id(600 + n),
    sellerOrderReference: `MP-7K3D-9Q${String(n).padStart(2, '0')}-1`,
    orderLineId: null,
    kind,
    direction,
    amount: String(4500 + n * 1375),
    currency: 'AUD',
    rateBps: null,
    baseAmount: null,
    rewardAmount: null,
    sourceId: null,
    occurredAt: `2026-12-${String(26 - n).padStart(2, '0')}T0${n % 10}:30:00Z`,
    recordedAt: `2026-12-${String(26 - n).padStart(2, '0')}T0${n % 10}:31:00Z`,
  };
});

export function callApi(_method: string, path: string) {
  if (path.startsWith('commission-payouts/admin/ledger?')) {
    const pages = path.includes('page=');
    return Promise.resolve({
      ok: true,
      status: 200,
      body: {
        entries,
        total: pages ? 1284 : null,
        page: pages ? 1 : null,
        pageSize: 25,
        nextCursor: pages ? null : `1.${id(1)}`,
      },
    });
  }
  return Promise.resolve({ ok: false, failure: { status: 404, code: 'not-found' } });
}
