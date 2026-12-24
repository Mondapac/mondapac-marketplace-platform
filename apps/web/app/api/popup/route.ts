import { cookies } from 'next/headers';
import { DELIVER_TO_COOKIE, deliverToOf } from '../../../src/delivery/deliver-to.ts';
import { NO_POPUPS } from '../../../src/popup/popup-answer.ts';
import { isDevice, loadPopups } from '../../../src/popup/popup-source.ts';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' };

/**
 * The promotion popups of a page: `GET /api/popup?path=<pathname>&device=desktop|mobile` answers
 * `{ popups, globalRestDays, holdWithCart }`: up to three checked popups, best first, and the
 * Market's rules for all of them; the browser shows the first its memory allows. The browser asks
 * here and never the API, so the Market and the client address stay on the server. The postcode the
 * buyer chose comes from their cookie, never from the address of this request, so it is in no log
 * line of it. Always 200 with no popups when there is nothing to show (an unknown page, a
 * failed read, sample data), so a page view never sees an error from a promotion.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const path = params.get('path') ?? '';
  const device = params.get('device');
  if (!path.startsWith('/') || path.length > 300 || !isDevice(device)) {
    return Response.json(NO_POPUPS, { headers: NO_STORE });
  }
  const place = deliverToOf((await cookies()).get(DELIVER_TO_COOKIE)?.value);
  const answer = await loadPopups(path, device, place?.postcode ?? null);
  return Response.json(answer, { headers: NO_STORE });
}
