import { loadMegaMenu } from '../../../src/storefront/mega-menu-source.ts';

export const dynamic = 'force-dynamic';

/**
 * The mega menu of the page a buyer moved to: `GET /api/mega-menu?path=<pathname>`. The browser asks
 * only while pages may show different menus, and never the API itself, so the Market and the client
 * address stay on the server. Always 200: `menu: null` draws no bar, also after a failed read.
 */
export async function GET(request: Request) {
  const path = new URL(request.url).searchParams.get('path') ?? '';
  return Response.json(await loadMegaMenu(path), { headers: { 'cache-control': 'no-store' } });
}
