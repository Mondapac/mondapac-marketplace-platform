import { NextResponse, type NextRequest } from 'next/server';
import { REQUESTED_PATH_HEADER } from '@mondapac/panel-server/return-to';
import {
  emailImageSource,
  previewFrameSource,
  securityHeaders,
} from './src/server/security-headers.ts';
import { isStreetMapPath } from './src/server/seller-map-config.ts';
import {
  readStreetMap,
  STREET_MAP_HEADER,
  writeStreetMap,
} from './src/server/street-map-source.ts';

// Runs before every page (Next 16 "proxy"): sets the nonce and the security headers. Access
// control is not decided here; the relay and the page do that (ADR-0034 decision 6).
//
// The BFF relay (`/api/...`) is left out of the matcher on purpose. For every request a proxy
// matches, Next clones the body into memory up to 10 MB and cuts the rest, which broke an upload
// of more than about 7.5 MB (the import file in base64 is 14.5 MB) and buffered unauthenticated
// bodies. Nothing the proxy does is needed there: the nonce and the CSP serve rendered pages,
// and the relay sets its own `nosniff` and `cache-control` on every answer (`bff.ts`). Its body
// is capped by the relay itself, after the session is known (Hassan I-585-5, M-599-1).
export async function proxy(request: NextRequest) {
  const streetMap = isStreetMapPath(request.nextUrl.pathname)
    ? await readStreetMap(request.headers)
    : null;
  const nonce = btoa(crypto.randomUUID());
  const headers = securityHeaders(
    nonce,
    process.env.NODE_ENV !== 'production',
    // The page editor's Preview frames the buyer site on the Content pages only.
    previewFrameSource(request.nextUrl.pathname, process.env['PANEL_STOREFRONT_ORIGIN']),
    // The policy is the document's: every link to and from the map loads a new one.
    streetMap !== null,
    // The preview of an email loads the email's logo from the buyer site.
    emailImageSource(request.nextUrl.pathname, process.env['PANEL_STOREFRONT_ORIGIN']),
  );
  const forwarded = new Headers(request.headers);
  forwarded.set('x-nonce', nonce);
  // The page draws the street map this policy was written for.
  forwarded.delete(STREET_MAP_HEADER);
  if (streetMap !== null) forwarded.set(STREET_MAP_HEADER, writeStreetMap(streetMap));
  // The page asked for, so sign-in can return to it (always set here, never taken from the browser).
  forwarded.set(REQUESTED_PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
  forwarded.set('content-security-policy', headers['content-security-policy'] ?? '');
  const response = NextResponse.next({ request: { headers: forwarded } });
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  return response;
}

export const config = {
  matcher: [{ source: '/((?!_next/static|_next/image|favicon.ico|api/).*)' }],
};
