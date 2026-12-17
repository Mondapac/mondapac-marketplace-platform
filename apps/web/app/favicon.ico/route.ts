import { apiGetBytes } from '../../src/storefront/api.ts';
import { DEFAULT_FAVICON } from '../../src/seo/default-favicon.ts';
import { loadSiteSeo, siteIconPath } from '../../src/seo/seo-settings.ts';

// The fixed /favicon.ico (browsers and crawlers ask for it without reading the page). The Market's
// uploaded site icon when it has one, else the leaf mark. A day of cache for the upload, five minutes for the leaf mark.
export const dynamic = 'force-dynamic';

const BASE = { 'content-type': 'image/x-icon', 'x-content-type-options': 'nosniff' } as const;
/** The uploaded icon keeps a day; the leaf mark only minutes, so an upload shows soon. */
const UPLOADED = { ...BASE, 'cache-control': 'public, max-age=86400' } as const;
const LEAF = { ...BASE, 'cache-control': 'public, max-age=300' } as const;

export async function GET(): Promise<Response> {
  const site = await loadSiteSeo();
  if (site.siteIcon !== null) {
    // The API route has no leading slash for the read.
    const answer = await apiGetBytes(siteIconPath(site.siteIcon, 'favicon.ico').slice(1));
    if (answer.kind === 'ok' && answer.body.bytes.length > 0) {
      return new Response(Buffer.from(answer.body.bytes), { headers: UPLOADED });
    }
  }
  return new Response(Buffer.from(DEFAULT_FAVICON), { headers: LEAF });
}
