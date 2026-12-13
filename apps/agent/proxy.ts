import { NextResponse, type NextRequest } from 'next/server';
import { REQUESTED_PATH_HEADER } from '@mondapac/panel-server/return-to';
import { securityHeaders } from './src/server/security-headers.ts';

// Runs before every page of the agent portal (Next 16 "proxy"): sets a fresh nonce and the
// security headers. Access control is not decided here; the relay and the page do that
// (ADR-0034 decision 6).
//
// The BFF relay (`/api/...`) is left out of the matcher, as in the other panels: Next would clone
// every matched body into memory before the relay's own cap, and nothing here is needed there (the
// nonce and the CSP serve rendered pages; the relay sets `nosniff` and `cache-control` itself).
export function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const headers = securityHeaders(nonce, process.env.NODE_ENV !== 'production');
  const forwarded = new Headers(request.headers);
  forwarded.set('x-nonce', nonce);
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
