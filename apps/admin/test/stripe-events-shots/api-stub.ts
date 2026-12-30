// The panel's API client, answered from fixtures: the Stripe event routes and nothing else.
import { events } from './fixtures.ts';

export function callApi(_method: string, path: string) {
  if (path.startsWith('payments/admin/stripe-events?')) {
    return Promise.resolve({
      ok: true,
      status: 200,
      body: {
        events,
        counts: { attention: 4, failed: 9, waiting: 1, refused: 2, rerun: 3 },
        total: 4,
        page: 1,
        pageSize: 25,
        nextCursor: null,
      },
    });
  }
  return Promise.resolve({ ok: false, failure: { status: 404, code: 'not-found' } });
}
