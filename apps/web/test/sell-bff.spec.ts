import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseStorefrontApiConfig, type StorefrontApiConfig } from '../src/storefront/config.ts';
import { parseSellerSignInUrls } from '../src/storefront/seller-sign-in.ts';
import { clearPageReadCache } from '../src/storefront/page-read-cache.ts';
import {
  callSellerSignUp,
  mapSignUpAnswer,
  signUpHeaders,
  signUpRulesOf,
} from '../src/storefront/seller-sign-up-api.ts';

// The storefront BFF's seller sign-up calls (PR #443's server path; Hassan's conditions from
// PR #442): the storefront origin, same-origin, the Market and an address signed under a
// storefront key; answers mapped to invalid, throttled, closed or failed only.

const SECRET = Buffer.alloc(32, 7);
const ENV = {
  API_BASE_URL: 'http://localhost:3000',
  STOREFRONT_HOSTS: 'http://storefront.localhost:3003=ZZ, https://shop.example.au=AU',
  SELLER_SIGN_IN_URLS:
    'ZZ=http://seller.localhost:3001/sign-in,AU=https://seller.example.au/sign-in',
  BFF_CLIENT_ADDRESS_KEY_ID: 'storefront',
  BFF_CLIENT_ADDRESS_SECRET: SECRET.toString('base64'),
};
const config = parseStorefrontApiConfig(ENV) as StorefrontApiConfig;
const ZZ = config.hosts[0]!;
const target = {
  apiBaseUrl: config.apiBaseUrl,
  clientAddressKey: config.clientAddressKey!,
  host: ZZ,
};
const ADDRESS = '203.0.113.9';
const incoming = new Headers({ 'x-mp-client-address': ADDRESS, 'x-client-address': 'forged' });
const AREAS = [{ names: { en: 'North' } }, { names: { en: 'Coast' } }];
const NOW = 1_800_000_000_000;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  clearPageReadCache();
});

describe('seller sign-in pages', () => {
  it('reads one https page per Market, on the seller host', () => {
    expect(parseSellerSignInUrls(ENV.SELLER_SIGN_IN_URLS, config.hosts)).toEqual({
      ZZ: 'http://seller.localhost:3001/sign-in',
      AU: 'https://seller.example.au/sign-in',
    });
    expect(parseSellerSignInUrls('', config.hosts)).toEqual({});
  });

  it.each([
    ['AU=http://seller.example.au/sign-in', 'must use https'],
    ['AU=javascript:alert(1)', 'must use https'],
    ['AU=https://user:pw@seller.example.au/sign-in', 'must use https'],
    ['AU=https://shop.example.au/sign-in', "seller panel's host"],
    ['au=https://seller.example.au/sign-in', 'Market code'],
    ['https://seller.example.au/sign-in', 'not MARKET=url'],
    ['AU=https://seller.example.au/a,AU=https://seller.example.au/b', 'twice'],
    ['NZ=https://seller.example.nz/sign-in', "no sign-in page for Market 'AU'"],
  ])('refuses %j', (raw, message) => {
    expect(() => parseSellerSignInUrls(raw, [config.hosts[1]!])).toThrow(message);
  });
});

describe('seller sign-up headers', () => {
  it('sends the storefront origin, same-origin, the Market and a storefront-signed address', () => {
    const headers = signUpHeaders({ ...target, incoming, now: () => NOW });
    expect(headers.get('origin')).toBe('http://storefront.localhost:3003');
    expect(headers.get('sec-fetch-site')).toBe('same-origin');
    expect(headers.get('x-market-id')).toBe('ZZ');
    expect(headers.get('content-type')).toBe('application/json');
    const seconds = NOW / 1000;
    const signature = createHmac('sha256', SECRET)
      .update(`v1\nstorefront\n${seconds}\n${ADDRESS}\nZZ`)
      .digest('base64url');
    // The address server.mjs set; the browser's own header is never relayed.
    expect(headers.get('x-client-address')).toBe(
      `v1;k=storefront;t=${seconds};a=${ADDRESS};s=${signature}`,
    );
    expect([...headers.keys()].sort()).toEqual([
      'accept',
      'content-type',
      'origin',
      'sec-fetch-site',
      'x-client-address',
      'x-market-id',
    ]);
  });
});

describe('seller sign-up answers', () => {
  const reference = `sr1_${'aB3-_'.repeat(9)}`;

  it('maps 202 to accepted and 429 to throttled with the wait', () => {
    expect(mapSignUpAnswer(202, { reference }, null)).toEqual({ kind: 'accepted', reference });
    const throttled = { code: 'request.throttled', details: { retryAfterSeconds: 42 } };
    expect(mapSignUpAnswer(429, throttled, '50')).toEqual({
      kind: 'throttled',
      retryAfterSeconds: 42,
    });
    expect(mapSignUpAnswer(429, null, '50')).toEqual({
      kind: 'throttled',
      retryAfterSeconds: 50,
    });
    expect(mapSignUpAnswer(429, null, null)).toEqual({
      kind: 'throttled',
      retryAfterSeconds: 60,
    });
    expect(mapSignUpAnswer(429, null, '999999')).toEqual({
      kind: 'throttled',
      retryAfterSeconds: 3600,
    });
  });

  it('maps the fields the form can show to invalid', () => {
    const body = {
      code: 'validation.failed',
      details: {
        fields: [
          { path: 'displayName', code: 'characters' },
          { path: 'email', code: 'format' },
        ],
      },
    };
    expect(mapSignUpAnswer(400, body, null)).toEqual({
      kind: 'invalid',
      fields: { name: 'name-characters', email: 'email-format' },
    });
  });

  it.each([
    [202, null],
    [202, {}],
    [202, { reference: 'other' }],
    [202, { reference: 'sr1_a#b' }],
    [400, { code: 'validation.failed', details: { fields: [] } }],
    [
      400,
      {
        code: 'validation.failed',
        details: { fields: [{ path: 'extra', code: 'unknown-field' }] },
      },
    ],
    [400, { code: 'validation.failed', details: { fields: [{ path: 'email', code: 'type' }] } }],
    [400, { code: 'something.else' }],
    [403, { code: 'request.csrf' }],
    [401, { code: 'session.invalid' }],
    [415, { code: 'request.body-unsupported' }],
    [503, { code: 'request.busy', details: { retryAfterSeconds: 5 } }],
    [503, { code: 'access.unavailable' }],
    [500, null],
    [302, null],
  ])('maps %i %j to failed', (status, body) => {
    expect(mapSignUpAnswer(status, body, null)).toEqual({ kind: 'failed' });
  });
});

describe('seller sign-up calls', () => {
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(body === null ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    });

  it('posts the body to the route and maps the answer', async () => {
    const send = vi.fn<typeof fetch>(() =>
      Promise.resolve(json(202, { code: 'seller-sign-up.code-sent', reference: 'sr1_abc' })),
    );
    const log = vi.fn();
    const body = { displayName: 'Maryam', email: 'maryam@example.com' };
    await expect(
      callSellerSignUp({ ...target, incoming, fetch: send, log }, body),
    ).resolves.toEqual({ kind: 'accepted', reference: 'sr1_abc' });
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://localhost:3000/identity/seller/sign-up/code');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    expect(JSON.parse(init.body as string)).toEqual(body);
    expect(log).not.toHaveBeenCalled();
  });

  it('logs a failure with codes and ids only, never the address', async () => {
    const send = vi.fn(() =>
      Promise.resolve(
        json(403, { statusCode: 403, code: 'request.csrf' }, { 'x-correlation-id': 'c-1' }),
      ),
    );
    const log = vi.fn();
    const body = { email: 'maryam@example.com' };
    await expect(
      callSellerSignUp({ ...target, incoming, fetch: send, log }, body),
    ).resolves.toEqual({ kind: 'failed' });
    expect(log).toHaveBeenCalledWith({
      msg: 'storefront.seller-sign-up.failed',
      status: 403,
      code: 'request.csrf',
      marketId: 'ZZ',
      correlationId: 'c-1',
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain('maryam');
  });

  it('fails when the API cannot be reached or the request skipped server.mjs', async () => {
    const log = vi.fn();
    const down = vi.fn(() => Promise.reject(new TypeError('fetch failed')));
    await expect(callSellerSignUp({ ...target, incoming, fetch: down, log }, {})).resolves.toEqual({
      kind: 'failed',
    });
    const send = vi.fn(() => Promise.resolve(json(202, {})));
    await expect(
      callSellerSignUp({ ...target, incoming: new Headers(), fetch: send, log }, {}),
    ).resolves.toEqual({ kind: 'failed' });
    expect(send).not.toHaveBeenCalled();
    expect(log.mock.calls.map(([line]) => (line as { msg: string }).msg)).toEqual([
      'storefront.seller-sign-up.unreachable',
      'storefront.seller-sign-up.unreachable',
    ]);
  });
});

describe('the sign-up switch and rules', () => {
  it('maps the closed answer, and only that refusal', () => {
    const map = (status: number, code: string) => mapSignUpAnswer(status, { code }, null);
    expect(map(403, 'seller-sign-up.closed')).toEqual({ kind: 'closed' });
    expect(map(403, 'request.csrf')).toEqual({ kind: 'failed' });
  });

  it.each([[null], [{}], [{ open: 'true' }]])('does not take %j for an answer', (body) => {
    expect(signUpRulesOf(body)).toBeNull();
  });
});

describe('sell page wired through the BFF', () => {
  const RULES = {
    open: true,
    businessIdentifierScheme: 'zz-corp-no',
  };
  const RULES_URL = 'http://localhost:3000/identity/seller/sign-up';
  async function connected(host: string, env: Record<string, string> = {}, rules: object = RULES) {
    for (const [name, value] of Object.entries({ ...ENV, ...env })) vi.stubEnv(name, value);
    vi.doMock('next/headers', () => ({
      headers: () => Promise.resolve(new Headers({ host, 'x-mp-client-address': ADDRESS })),
    }));
    const send = vi.fn((url: string, init: RequestInit) => {
      return Promise.resolve(
        url === RULES_URL && init.method !== 'POST'
          ? Response.json(rules)
          : Response.json({ reference: 'sr1_abc' }, { status: 202 }),
      );
    });
    vi.stubGlobal('fetch', send);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const actions = await import('../src/sell/actions.ts');
    const source = await import('../src/storefront/source.ts');
    return { ...actions, ...source, send };
  }

  it('starts the sign-up through the API and names the code page of the seller panel', async () => {
    const { signUpSeller, loadSellerSignInUrl, send } = await connected(
      'storefront.localhost:3003',
    );
    const form = { name: ' Maryam Rahimi ', email: ' maryam@example.com ' };
    await expect(signUpSeller(form)).resolves.toEqual({
      kind: 'accepted',
      next: 'http://seller.localhost:3001/sign-up/code#sr1_abc',
    });
    expect(send.mock.calls.map(([url]) => url)).toEqual([RULES_URL, `${RULES_URL}/code`]);
    expect(JSON.parse(send.mock.calls[1]![1].body as string)).toEqual({
      displayName: 'Maryam Rahimi',
      email: 'maryam@example.com',
    });
    expect(await loadSellerSignInUrl()).toBe('http://seller.localhost:3001/sign-in');
  });

  it('sends nothing while the Market is closed', async () => {
    const closed = await connected('storefront.localhost:3003', {}, { ...RULES, open: false });
    await expect(
      closed.signUpSeller({ name: 'Maryam', email: 'maryam@example.com' }),
    ).resolves.toEqual({ kind: 'closed' });
    expect(closed.send.mock.calls.some(([, init]) => init.method === 'POST')).toBe(false);
  });

  it('reads the switch and the rules for the page; a failed read is a closed sign-up', async () => {
    vi.doMock('next-intl/server', () => ({ getLocale: () => Promise.resolve('en') }));
    const { loadSellerSignUp, send } = await connected('storefront.localhost:3003');
    expect(await loadSellerSignUp()).toMatchObject({
      open: true,
      businessIdentifier: 'zz-corp-no',
    });
    send.mockImplementation(() => Promise.resolve(new Response(null, { status: 503 })));
    expect(await loadSellerSignUp()).toMatchObject({ open: false, businessIdentifier: null });
  });

  it.each([
    ['North and Coast', () => Response.json({ areas: AREAS, attribution: 'Test' })],
    [null, () => new Response(null, { status: 503 })],
  ])('names the open delivery areas on the sell page (%s)', async (names, answer) => {
    vi.doMock('next-intl/server', () => ({ getLocale: () => Promise.resolve('en') }));
    const { loadSellerSignUp, send } = await connected('storefront.localhost:3003');
    send.mockImplementation(() => Promise.resolve(answer()));
    const setup = await loadSellerSignUp();
    expect(setup.serviceArea).toBe(names);
    expect(setup.sellerSignInUrl).toBe('http://seller.localhost:3001/sign-in');
    expect(send.mock.calls.map(([url]) => String(url)).sort()).toEqual([
      RULES_URL,
      'http://localhost:3000/shipping/delivery-area-map',
    ]);
  });

  it('fails without a call for a host that is not listed', async () => {
    const { signUpSeller, send } = await connected('evil.localhost:3003');
    await expect(signUpSeller({ name: 'Maryam', email: 'maryam@example.com' })).resolves.toEqual({
      kind: 'failed',
    });
    expect(send).not.toHaveBeenCalled();
  });

  // Allowed only while every host is *.localhost (the base's start-up tripwire).
  const NO_KEY = {
    STOREFRONT_HOSTS: 'http://storefront.localhost:3003=ZZ',
    SELLER_SIGN_IN_URLS: 'ZZ=http://seller.localhost:3001/sign-in',
    BFF_CLIENT_ADDRESS_KEY_ID: '',
    BFF_CLIENT_ADDRESS_SECRET: '',
  };

  it('without a key, on a local host, sends what the local seller panel form sends', async () => {
    const { signUpSeller, send } = await connected('storefront.localhost:3003', NO_KEY);
    await expect(signUpSeller({ name: 'Maryam', email: 'maryam@example.com' })).resolves.toEqual({
      kind: 'accepted',
      next: 'http://seller.localhost:3001/sign-up/code#sr1_abc',
    });
    const headers = new Headers(send.mock.calls[1]![1].headers);
    expect(headers.get('origin')).toBe('http://seller.localhost:3001');
    expect(headers.get('sec-fetch-site')).toBe('same-origin');
    expect(headers.has('x-client-address')).toBe(false);
  });

  it.each([
    ['no seller panel is set', ''],
    ['the seller panel is not local', 'ZZ=https://seller.example.au/sign-in'],
  ])('without a key, fails without a call when %s', async (_, urls) => {
    const { signUpSeller, send } = await connected('storefront.localhost:3003', {
      ...NO_KEY,
      SELLER_SIGN_IN_URLS: urls,
    });
    await expect(signUpSeller({ name: 'Maryam', email: 'maryam@example.com' })).resolves.toEqual({
      kind: 'failed',
    });
    expect(send.mock.calls.some(([, init]) => init.method === 'POST')).toBe(false);
    expect(console.log).toHaveBeenCalledWith(
      JSON.stringify({ msg: 'storefront.seller-sign-up.off', reason: 'no-local-seller-panel' }),
    );
  });

  it('without a key, sends nothing from a real host', async () => {
    const { signUpSeller, submitSupportMessage, send } = await connected('shop.example.au', {
      ...NO_KEY,
      STOREFRONT_HOSTS: ENV.STOREFRONT_HOSTS,
      SELLER_SIGN_IN_URLS: ENV.SELLER_SIGN_IN_URLS,
    });
    await expect(signUpSeller({ name: 'Maryam', email: 'maryam@example.com' })).rejects.toThrow(
      'must sign the client address',
    );
    await expect(submitSupportMessage({} as never)).rejects.toThrow('must sign the client address');
    expect(send).not.toHaveBeenCalled();
  });

  it('without a key, on a local host, sends the contact form under its own origin', async () => {
    const { submitSupportMessage, send } = await connected('storefront.localhost:3003', NO_KEY);
    await expect(submitSupportMessage({} as never)).resolves.toEqual({ kind: 'sent' });
    const [url, init] = send.mock.calls[0]!;
    expect(url).toBe('http://localhost:3000/notifications/support-messages');
    const headers = new Headers(init.headers);
    expect(headers.get('origin')).toBe('http://storefront.localhost:3003');
    expect(headers.has('x-client-address')).toBe(false);
  });
});
