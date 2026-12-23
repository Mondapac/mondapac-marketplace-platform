// The panel's API client, answered by the scenario in the address (`?s=`).
const scenario = new URLSearchParams(window.location.search).get('s') ?? 'ok';
const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const items = [
  {
    id: '0190a000-0000-7000-8000-000000000003',
    kind: 'admin.assistant-spend-cap-reached',
    params: { cap: 'daily' },
    createdAt: at(4),
    read: false,
  },
  {
    id: '0190a000-0000-7000-8000-000000000002',
    kind: 'admin.review-held',
    params: {},
    createdAt: at(30),
    read: false,
  },
];

export function callApi(method: string, path: string) {
  if (scenario === 'signed-out') {
    return Promise.resolve({ ok: false, failure: { status: 401, code: 'session.invalid' } });
  }
  const body = path.endsWith('/unread-count')
    ? { unread: 2, newest: items[0] }
    : method === 'POST'
      ? { marked: 1 }
      : { items, next: null };
  return Promise.resolve({ ok: true, status: 200, body });
}
