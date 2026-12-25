import { NextResponse, type NextRequest } from 'next/server';
import { openLink } from '../../../src/campaign-link/open-link.ts';
import { CONSENT_COOKIE } from '../../../src/consent/consent.ts';
import { storefrontApiConfig } from '../../../src/storefront/config.ts';

export const dynamic = 'force-dynamic';

/**
 * A campaign link (marketing plan PR 4.3): counts the visit and sends the browser to the link's
 * page. 302 and never cached: an admin may choose another page for a printed address.
 */
export async function GET(
  request: NextRequest,
  { params }: { readonly params: Promise<{ slug: string }> },
): Promise<NextResponse> {
  const { slug } = await params;
  const { location, cookie } = await openLink(
    storefrontApiConfig(),
    request.headers,
    request.cookies.get(CONSENT_COOKIE)?.value,
    slug,
  );
  // Written relative, so the answer never depends on the host the server sees.
  const response = new NextResponse(null, {
    status: 302,
    headers: { location, 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' },
  });
  if (cookie !== null) response.cookies.set(cookie.name, cookie.value, cookie.options);
  return response;
}
