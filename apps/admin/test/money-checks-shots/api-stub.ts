// The panel's API client, answered from fixtures: the money checks routes and nothing else.
import { checks, differences } from './fixtures.ts';

export function callApi(_method: string, path: string) {
  if (path === 'commission-payouts/admin/money-checks') {
    return Promise.resolve({ ok: true, status: 200, body: { checks } });
  }
  if (path.startsWith('commission-payouts/admin/money-checks/differences?')) {
    return Promise.resolve({
      ok: true,
      status: 200,
      body: {
        differences,
        counts: { open: 4, closed: 12, cleared: 3, all: 19 },
        total: 4,
        page: 1,
        pageSize: 25,
        nextCursor: null,
        searchCapped: false,
      },
    });
  }
  return Promise.resolve({ ok: false, failure: { status: 404, code: 'not-found' } });
}
