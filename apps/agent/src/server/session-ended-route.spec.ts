import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// /session-ended clears the rejected cookie and sends the browser to sign-in with the notice,
// carrying a safe ?next= along. The API answer is a double.

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('./config.ts', () => ({ panelConfig: () => ({ apiBaseUrl: 'http://api.test' }) }));
vi.mock('./bff.ts', () => ({
  panelHostFor: () => ({ origin: 'http://agent.localhost:3004', marketId: 'AU' }),
  upstreamHeaders: (request: Request) => new Headers(request.headers),
  isSessionSetCookie: (line: string, marketId: string) =>
    line.trimStart().startsWith(`__Host-session-agent-${marketId}=`),
}));

import { GET, POST } from '../../app/session-ended/route.ts';

const visit = (query: string) =>
  GET(new Request(`http://agent.localhost:3004/session-ended${query}`));

beforeEach(() => {
  mocks.fetch.mockReset();
  mocks.fetch.mockResolvedValue(
    new Response(null, {
      status: 401,
      headers: { 'set-cookie': '__Host-session-agent-AU=; Max-Age=0' },
    }),
  );
  vi.stubGlobal('fetch', mocks.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe('/session-ended', () => {
  it('answers a repeated form POST with a 303 to sign-in, and never passes its body on', async () => {
    const response = await POST(
      new Request('http://agent.localhost:3004/session-ended', {
        method: 'POST',
        body: new URLSearchParams({ password: 'not-a-real-password' }),
      }),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(
      'http://agent.localhost:3004/sign-in?notice=session-ended',
    );
    expect(mocks.fetch.mock.calls[0]?.[1]).not.toHaveProperty('body');
  });

  it('passes the page asked for on to sign-in with the notice', async () => {
    const response = await visit('?next=%2Forders%3Fview%3Dlate');
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(
      'http://agent.localhost:3004/sign-in?notice=session-ended&next=%2Forders%3Fview%3Dlate',
    );
    expect(response.headers.get('set-cookie')).toContain('__Host-session-agent-AU=');
  });

  it.each(['%2F%2Fevil.example', '%2F.%2F%2Fevil.example', 'https%3A%2F%2Fevil.example'])(
    'drops a next that could leave the portal: %s',
    async (next) => {
      const response = await visit(`?next=${next}`);
      expect(response.headers.get('location')).toBe(
        'http://agent.localhost:3004/sign-in?notice=session-ended',
      );
    },
  );

  it('opens the page asked for when the session turns out to be fine', async () => {
    mocks.fetch.mockResolvedValue(new Response('{}', { status: 200 }));
    const response = await visit('?next=%2Forders');
    expect(response.headers.get('location')).toBe('http://agent.localhost:3004/orders');
  });
});

describe('/session-ended cookies', () => {
  it("relays the clearing of the portal's own session cookie only", async () => {
    const headers = new Headers();
    headers.append('set-cookie', '__Host-session-agent-AU=; Max-Age=0; Path=/; Secure; HttpOnly');
    headers.append('set-cookie', '__Host-session-admin-AU=; Max-Age=0; Path=/; Secure; HttpOnly');
    headers.append('set-cookie', 'other=1; Path=/');
    headers.append('set-cookie', '__Host-session-agent-NZ=; Max-Age=0; Path=/; Secure; HttpOnly');
    mocks.fetch.mockResolvedValue(new Response(null, { status: 401, headers }));
    const response = await visit('');
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(/^__Host-session-agent-AU=;/);
  });
});
