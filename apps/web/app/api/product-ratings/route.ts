import { loadCardRatings } from '../../../src/reviews/reviews-source.ts';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const HEADERS = { 'cache-control': 'no-store' } as const;
const MAX_IDS = 48;

/**
 * The star average and count of the products on a page of cards. Public, no session; read through
 * the same server-side read as the product page, so the API's origin and rate-limit identity stay
 * on the server. `ids` is a comma list of 1 to 48 product ids, each checked. "Off or nothing to
 * show" is a 404; a throttled or failed read is 429 or 503, so a client can back off.
 */
export async function GET(request: Request) {
  const ids = (new URL(request.url).searchParams.get('ids') ?? '').split(',');
  if (ids.length < 1 || ids.length > MAX_IDS || !ids.every((id) => UUID.test(id))) {
    return Response.json({ code: 'validation.failed' }, { status: 400, headers: HEADERS });
  }
  const read = await loadCardRatings(ids.map((id) => id.toLowerCase()));
  if (read.kind === 'ok') return Response.json(read.ratings, { headers: HEADERS });
  if (read.kind === 'off') {
    return Response.json({ code: 'reviews.disabled' }, { status: 404, headers: HEADERS });
  }
  if (read.kind === 'throttled') {
    return Response.json(
      { code: 'request.throttled' },
      { status: 429, headers: { ...HEADERS, 'retry-after': '30' } },
    );
  }
  return Response.json({ code: 'reviews.unavailable' }, { status: 503, headers: HEADERS });
}
