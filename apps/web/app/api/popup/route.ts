import { isDevice, loadPopup } from '../../../src/popup/popup-source.ts';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' };

/**
 * The promotion popup of a page: `GET /api/popup?path=<pathname>&device=desktop|mobile`. The
 * browser asks here and never the API, so the Market and the client address stay on the server.
 * Always 200 with `{ popup: null }` when there is nothing to show (an unknown page, a failed read,
 * sample data), so a page view never sees an error from a promotion.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const path = params.get('path') ?? '';
  const device = params.get('device');
  if (!path.startsWith('/') || path.length > 300 || !isDevice(device)) {
    return Response.json({ popup: null }, { headers: NO_STORE });
  }
  return Response.json({ popup: await loadPopup(path, device) }, { headers: NO_STORE });
}
