// The panel's API client, answered from fixtures: the list route and nothing else.
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const stores = [
  'Cedar Lane Halal Meats',
  'Sunnybank Butchery and Fine Foods of Greater Brisbane',
  null,
  'Logan Road Grocer',
  'Inala Spice House',
];
const amount = (minor: number) => ({ amountMinor: String(minor), currency: 'AUD' });
const account = (state: string, coolingOffUntil: string | null = null) => ({
  account: { state, coolingOffUntil },
});
const kinds: readonly (readonly [string, object])[] = [
  ['dispute', { disputeId: id(900), origin: 'system' }],
  ['account-not-ready', { ...account('remindable'), actions: ['open'] }],
  ['admin-review', { origin: 'admin', actions: ['open', 'release'] }],
  ['account-not-ready', account('reminded-today')],
  ['refund-pending', { origin: 'system', alsoStopped: true, amount: amount(0) }],
  ['below-minimum', { minimum: amount(2500), amount: amount(1240) }],
  ['cooling-off', account('cooling-off', '2026-12-30T03:30:00Z')],
  ['account-not-ready', account('in-review')],
  ['bank-change', { origin: 'system' }],
  ['account-not-ready', account('rejected')],
  ['seller-suspended', { origin: 'system' }],
  ['account-not-ready', account('ready')],
  ['zone-missing', {}],
  ['payouts-paused', {}],
  ['second-factor-required', {}],
  ['business-id-recheck', {}],
];
const blocked = new Set([
  'account-not-ready',
  'below-minimum',
  'cooling-off',
  'zone-missing',
  'payouts-paused',
  'second-factor-required',
  'business-id-recheck',
]);
const items = kinds.map(([reason, more], n) => {
  const held = !blocked.has(reason);
  const order = held && reason !== 'seller-suspended' && reason !== 'bank-change';
  return {
    key: `${held ? 'hold' : 'seller'}:${id(n)}`,
    kind: held ? 'held' : 'blocked',
    sellerId: id(300 + n),
    storeName: stores[n % 5]!,
    sellerOrderId: order ? id(500 + n) : null,
    order: order ? { orderId: id(600 + n), reference: `MP-7K3D-9QX${n % 10}-1` } : null,
    reason,
    amount: amount(42000 + n * 13337),
    since: `2026-${n < 6 ? '11' : '12'}-${String(5 + n).padStart(2, '0')}T02:30:00Z`,
    alsoStopped: false,
    holdId: held ? id(n) : null,
    origin: null,
    disputeId: null,
    minimum: null,
    account: null,
    actions: ['open'],
    ...more,
  };
});

export function callApi(_method: string, path: string) {
  if (path.startsWith('commission-payouts/admin/held-money?')) {
    return Promise.resolve({
      ok: true,
      status: 200,
      body: {
        items,
        counts: { all: 143, held: 81, blocked: 62, 'over-14-days': 17 },
        totalAmount: amount(1284050),
        total: 143,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: true,
        searchCapped: false,
        capped: false,
      },
    });
  }
  return Promise.resolve({ ok: false, failure: { status: 404, code: 'not-found' } });
}
