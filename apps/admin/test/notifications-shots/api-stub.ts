// The panel's API client, answered from fixtures: the unread count and the notice list.
const SELLER = '0190a000-0000-7000-8000-0000000000b1';
const at = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const items = [
  {
    id: '0190a000-0000-7000-8000-000000000001',
    kind: 'admin.seller-review-alert',
    params: { sellerId: SELLER, alert: 'burst' },
    createdAt: at(4),
    read: false,
  },
  {
    id: '0190a000-0000-7000-8000-000000000002',
    kind: 'admin.seller-review-alert',
    params: { sellerId: SELLER, alert: 'arrival-problems' },
    createdAt: at(30),
    read: false,
  },
  {
    id: '0190a000-0000-7000-8000-000000000003',
    kind: 'admin.review-held',
    params: { reviewId: SELLER },
    createdAt: at(90),
    read: true,
  },
];
export function callApi(method: string, path: string) {
  if (path.endsWith('/unread-count')) {
    return Promise.resolve({ ok: true, status: 200, body: { unread: 2, newest: items[0] } });
  }
  if (method === 'POST') return Promise.resolve({ ok: true, status: 200, body: { marked: 1 } });
  return Promise.resolve({ ok: true, status: 200, body: { items, next: null } });
}
