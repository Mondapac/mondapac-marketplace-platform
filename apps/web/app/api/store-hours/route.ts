import { STORE_HOURS_MAX, storeHoursIds } from '../../../src/store-hours/store-hours.ts';
import { readStoreHours } from '../../../src/store-hours/store-hours-source.ts';

export const dynamic = 'force-dynamic';

const HEADERS = { 'cache-control': 'no-store' } as const;

/**
 * When stores are open, for the pages that are already open in a browser. Public, no session; read
 * through the server so the API's origin stays on it. `ids`: a comma list of 1 to 20 seller ids.
 */
export async function GET(request: Request) {
  const ids = (new URL(request.url).searchParams.get('ids') ?? '').split(',');
  if (ids.length > STORE_HOURS_MAX || storeHoursIds(ids).length !== ids.length) {
    return Response.json({ code: 'validation.failed' }, { status: 400, headers: HEADERS });
  }
  const answer = await readStoreHours(ids);
  if (answer === undefined) {
    return Response.json({ code: 'sellers.unavailable' }, { status: 503, headers: HEADERS });
  }
  if (!answer.enabled) return Response.json(answer, { headers: HEADERS });
  const { asOf, stores } = answer;
  const rows = Object.entries(stores).map(([sellerId, hours]) => ({ sellerId, ...hours }));
  return Response.json({ enabled: true, asOf, stores: rows }, { headers: HEADERS });
}
