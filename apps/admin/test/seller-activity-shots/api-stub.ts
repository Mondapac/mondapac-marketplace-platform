// The panel's API client in the screenshot harness: one Activity page, no saved-filter route.
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const rows = [
  [
    '2026-12-07T23:10:00Z',
    'staff',
    'Ada Admin',
    'commission-payouts.commission-rate.set',
    'money',
    ['rateBps'],
  ],
  [
    '2026-12-07T05:42:00Z',
    'person',
    null,
    'sellers.store-details.changed',
    'store',
    ['displayName', 'description'],
  ],
  ['2026-12-06T02:00:00Z', 'system', null, 'identity.seller-access.suspended', 'access', []],
  [
    '2026-12-05T21:15:00Z',
    'staff',
    'Ada Admin',
    'shipping.delivery-methods.changed',
    'delivery',
    ['holdDaysCarrier', 'pickupEnabled'],
  ],
  [
    '2026-12-04T03:30:00Z',
    'staff',
    'Ben Ops',
    'memberships.seller-plan.changed',
    'plan',
    ['planId'],
  ],
  ['2026-12-02T08:05:00Z', 'sign-up', null, 'identity.seller-access.applied', 'access', []],
] as const;
const empty = new URLSearchParams(window.location.search).get('s') === 'empty';
export async function callApi(method: string, path: string) {
  await Promise.resolve();
  if (!path.startsWith('sellers/admin/')) {
    return { ok: false, failure: { status: 404, code: 'not-found', details: {} } };
  }
  const items = empty
    ? []
    : rows.map(([occurredAt, kind, name, action, area, fields], n) => ({
        id: id(n + 1),
        occurredAt,
        actor: { kind, name },
        actingAs: n === 1,
        action,
        area,
        fields,
      }));
  return {
    ok: true,
    status: 200,
    body: {
      items,
      total: empty ? 0 : 38,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: !empty,
      counts: empty ? { all: 0, people: 0, system: 0 } : { all: 38, people: 31, system: 7 },
    },
  };
}
