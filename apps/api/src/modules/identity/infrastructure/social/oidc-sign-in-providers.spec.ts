import { createHmac, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { Temporal } from '@mondapac/shared-kernel';
import type { MarketId } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import {
  loadMarketConfigs,
  type MarketConfig,
} from '../../../../platform/market-config/market-config';
import type { Connections } from '../../../../platform/connections/connections';
import { ConnectionValues } from '../../../../platform/connections/connection-values';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { HmacFlowSecrets } from './hmac-flow-secrets';
import { GOOGLE_OIDC, OidcSignInProviders } from './oidc-sign-in-providers';
import type { FetchLike } from './provider-http';
import { connectionsWith } from '../../../../../test/support/connections-stub';

const AU = testMarketContext('AU', 'default');
const ZZ = testMarketContext('ZZ', 'default');
const CLIENT = {
  clientId: 'client-123.apps.googleusercontent.com',
  clientSecret: 'secret-xyz-123',
};

type Client = typeof CLIENT;
/** The key store with Google's client in it, asked again on each use. */
const connectionsOf = (client: Client | null | (() => Client | null)): Connections =>
  connectionsWith((_marketId, service) => {
    expect(service).toBe('google-sign-in');
    const now = typeof client === 'function' ? client() : client;
    return now === null
      ? { source: 'none', revision: 'none', reason: 'removed' }
      : {
          source: 'panel',
          overlap: null,
          revision: now.clientId,
          values: new ConnectionValues({
            'client-id': now.clientId,
            'client-secret': now.clientSecret,
          }),
        };
  });
const REDIRECT = 'https://storefront.au.mondapac.test/api/identity/customer/social/google/callback';
const NOW = Temporal.Instant.from('2026-10-19T23:00:00Z');
const clock = { now: () => NOW };
const nowSeconds = NOW.epochMilliseconds / 1000;

/** The test Markets, with Google sign-in configured for AU only, or for both with `zz`. */
function registry(oneTap?: boolean, zz = false): MarketRegistry {
  const configs = new Map<MarketId, MarketConfig>(
    loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS),
  );
  const google = { redirectUri: REDIRECT, ...(oneTap === undefined ? {} : { oneTap }) };
  for (const { marketId } of [AU, ZZ]) {
    const config = configs.get(marketId)!;
    const on = marketId === AU.marketId || zz;
    configs.set(marketId, {
      ...config,
      identity: { ...config.identity, socialSignIn: on ? { google } : undefined },
    });
  }
  return new MarketRegistry(configs);
}

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const JWKS = {
  keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'key-1', use: 'sig', alg: 'RS256' }],
};

function idToken(
  claims: Record<string, unknown>,
  key: KeyObject = privateKey,
  kid = 'key-1',
): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const head = `${part({ alg: 'RS256', kid, typ: 'JWT' })}.${part(claims)}`;
  return `${head}.${sign('RSA-SHA256', Buffer.from(head), key).toString('base64url')}`;
}

describe('OidcSignInProviders (social sign-in, Google)', () => {
  const secrets = new HmacFlowSecrets();
  const flow = secrets.derive(secrets.issue(), AU, 'google', 'sign-in')!;
  const goodClaims = () => ({
    iss: 'https://accounts.google.com',
    aud: CLIENT.clientId,
    sub: '1234567890',
    email: 'shopper@example.com',
    email_verified: true,
    nonce: flow.nonce,
    iat: nowSeconds - 10,
    exp: nowSeconds + 3600,
  });

  /** A fake provider: the token endpoint answers `token`, the JWKS endpoint `JWKS`. */
  function provider(token: { status: number; body: unknown }) {
    const calls: { url: string; body?: string }[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push({ url, ...(init.body === undefined ? {} : { body: init.body }) });
      const answer = url === GOOGLE_OIDC.tokenEndpoint ? token : { status: 200, body: JWKS };
      return Promise.resolve({
        status: answer.status,
        text: () => Promise.resolve(JSON.stringify(answer.body)),
      });
    };
    const providers = new OidcSignInProviders(registry(), connectionsOf(CLIENT), clock, fetchImpl);
    return { providers, calls };
  }

  it('is configured only where the server holds the client and the Market names its redirect URI', () => {
    const configured = new OidcSignInProviders(registry(), connectionsOf(CLIENT), clock);
    expect(configured.configured(AU)).toEqual(['google']);
    expect(configured.configured(ZZ)).toEqual([]);
    expect(configured.authorizationUrl(ZZ, 'google', flow)).toBeNull();
    const noClient = new OidcSignInProviders(registry(), connectionsOf(null), clock);
    expect(noClient.configured(AU)).toEqual([]);
  });

  it('uses the client as it is now: a replaced one at once, a removed one never again', async () => {
    let now: Client | null = CLIENT;
    const bodies: string[] = [];
    const providers = new OidcSignInProviders(
      registry(),
      connectionsOf(() => now),
      clock,
      (_url, { body }) => {
        bodies.push(body ?? '');
        return Promise.resolve({ status: 400, text: () => Promise.resolve('{}') });
      },
    );
    await providers.exchange(AU, 'google', 'the-code', flow);
    now = { clientId: 'client-456.apps.googleusercontent.com', clientSecret: 'secret-new-456' };
    expect(providers.authorizationUrl(AU, 'google', flow)).toContain('client-456');
    await providers.exchange(AU, 'google', 'the-code', flow);
    expect(bodies.map((body) => new URLSearchParams(body).get('client_secret'))).toEqual([
      CLIENT.clientSecret,
      'secret-new-456',
    ]);
    now = null;
    expect(providers.configured(AU)).toEqual([]);
    expect(providers.authorizationUrl(AU, 'google', flow)).toBeNull();
    expect(await providers.exchange(AU, 'google', 'the-code', flow)).toEqual({
      ok: false,
      error: 'provider.unavailable',
    });
    expect(bodies).toHaveLength(2);
  });

  it('builds the authorisation URL with the state, the nonce and the S256 challenge', () => {
    const url = new URL(
      new OidcSignInProviders(registry(), connectionsOf(CLIENT), clock).authorizationUrl(
        AU,
        'google',
        flow,
      )!,
    );
    expect(`${url.origin}${url.pathname}`).toBe(GOOGLE_OIDC.authorizationEndpoint);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: CLIENT.clientId,
      redirect_uri: REDIRECT,
      scope: 'openid email',
      state: flow.state,
      nonce: flow.nonce,
      code_challenge: flow.codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    expect(url.toString()).not.toContain(CLIENT.clientSecret);
    expect(url.toString()).not.toContain(flow.codeVerifier);
  });

  it('exchanges the code with the PKCE verifier and returns the verified identity', async () => {
    const { providers, calls } = provider({
      status: 200,
      body: { id_token: idToken(goodClaims()) },
    });

    const result = await providers.exchange(AU, 'google', 'the-code', flow);

    expect(result).toEqual({
      ok: true,
      value: { subject: '1234567890', email: 'shopper@example.com', emailVerified: true },
    });
    const form = new URLSearchParams(calls.find((c) => c.url === GOOGLE_OIDC.tokenEndpoint)!.body);
    expect(Object.fromEntries(form)).toEqual({
      grant_type: 'authorization_code',
      code: 'the-code',
      redirect_uri: REDIRECT,
      client_id: CLIENT.clientId,
      client_secret: CLIENT.clientSecret,
      code_verifier: flow.codeVerifier,
    });
  });

  it.each([
    ['another nonce', { nonce: 'replayed' }],
    ['another audience', { aud: 'someone-else' }],
    ['several audiences without azp', { aud: [CLIENT.clientId, 'x'] }],
    ['another issuer', { iss: 'https://evil.example' }],
    ['an expired token', { exp: nowSeconds - 120 }],
    ['a token from the future', { iat: nowSeconds + 600 }],
    ['no subject', { sub: undefined }],
  ])('rejects %s', async (_name, change) => {
    const { providers } = provider({
      status: 200,
      body: { id_token: idToken({ ...goodClaims(), ...change }) },
    });
    expect(await providers.exchange(AU, 'google', 'c', flow)).toEqual({
      ok: false,
      error: 'provider.rejected',
    });
  });

  it('rejects a token signed by another key, or by an unknown key id', async () => {
    const forged = provider({
      status: 200,
      body: { id_token: idToken(goodClaims(), other.privateKey) },
    });
    expect(await forged.providers.exchange(AU, 'google', 'c', flow)).toEqual({
      ok: false,
      error: 'provider.rejected',
    });
    const unknown = provider({
      status: 200,
      body: { id_token: idToken(goodClaims(), privateKey, 'key-9') },
    });
    expect(await unknown.providers.exchange(AU, 'google', 'c', flow)).toEqual({
      ok: false,
      error: 'provider.rejected',
    });
  });

  it('rejects alg none, an HMAC token and several audiences with another azp', async () => {
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${part({ alg: 'none', kid: 'key-1' })}.${part(goodClaims())}.`;
    const hmacHead = `${part({ alg: 'HS256', kid: 'key-1' })}.${part(goodClaims())}`;
    const hmac = `${hmacHead}.${createHmac('sha256', CLIENT.clientSecret).update(hmacHead).digest('base64url')}`;
    const otherAzp = idToken({ ...goodClaims(), aud: [CLIENT.clientId, 'x'], azp: 'x' });
    for (const token of [unsigned, hmac, otherAzp]) {
      const { providers } = provider({ status: 200, body: { id_token: token } });
      expect(await providers.exchange(AU, 'google', 'c', flow)).toEqual({
        ok: false,
        error: 'provider.rejected',
      });
    }
  });

  it('reports an unverified email as such', async () => {
    const { providers } = provider({
      status: 200,
      body: { id_token: idToken({ ...goodClaims(), email_verified: false }) },
    });
    expect(await providers.exchange(AU, 'google', 'c', flow)).toMatchObject({
      ok: true,
      value: { emailVerified: false },
    });
  });

  it('answers rejected for a refused code and unavailable for a provider error or outage', async () => {
    const refused = provider({ status: 400, body: { error: 'invalid_grant' } });
    expect(await refused.providers.exchange(AU, 'google', 'c', flow)).toEqual({
      ok: false,
      error: 'provider.rejected',
    });
    const down = provider({ status: 503, body: {} });
    expect(await down.providers.exchange(AU, 'google', 'c', flow)).toEqual({
      ok: false,
      error: 'provider.unavailable',
    });
    const unreachable = new OidcSignInProviders(registry(), connectionsOf(CLIENT), clock, () =>
      Promise.reject(new Error('ECONNRESET')),
    );
    expect(await unreachable.exchange(AU, 'google', 'c', flow)).toEqual({
      ok: false,
      error: 'provider.unavailable',
    });
  });
});

describe('OidcSignInProviders (Google One Tap)', () => {
  const secrets = new HmacFlowSecrets();
  const secret = secrets.issue();
  const nonce = secrets.oneTapNonce(secret, AU, 'google')!;
  const redirectFlow = secrets.derive(secret, AU, 'google', 'sign-in')!;
  const REJECTED = { ok: false, error: 'provider.rejected' };
  const claims = (change: object = {}) => ({
    iss: 'https://accounts.google.com',
    aud: CLIENT.clientId,
    azp: CLIENT.clientId,
    sub: '1234567890',
    email: 'shopper@example.com',
    email_verified: true,
    name: 'Ada Shopper',
    picture: 'https://lh3.googleusercontent.com/a/x',
    nonce,
    iat: nowSeconds - 10,
    exp: nowSeconds + 3600,
    ...change,
  });
  /** Google with its key set; the token endpoint answers `idTokenOfCode`. */
  const providersOf = (idTokenOfCode = '', markets = registry(true)) => {
    const urls: string[] = [];
    const fetchImpl: FetchLike = (url) => {
      urls.push(url);
      const body = url === GOOGLE_OIDC.tokenEndpoint ? { id_token: idTokenOfCode } : JWKS;
      return Promise.resolve({ status: 200, text: () => Promise.resolve(JSON.stringify(body)) });
    };
    const providers = new OidcSignInProviders(markets, connectionsOf(CLIENT), clock, fetchImpl);
    return { providers, urls };
  };
  const verify = (token: string) =>
    providersOf().providers.verifyCredential(AU, 'google', token, nonce);

  it('gives the client id only with the keys, the redirect URI and the Market switch', () => {
    const clientId = (markets: MarketRegistry, client: Client | null = CLIENT) =>
      new OidcSignInProviders(markets, connectionsOf(client), clock).oneTapClientId(AU, 'google');
    expect(clientId(registry(true))).toBe(CLIENT.clientId);
    expect(clientId(registry(false))).toBeNull();
    expect(clientId(registry())).toBeNull();
    expect(clientId(registry(true), null)).toBeNull();
    const { providers } = providersOf();
    expect(providers.oneTapClientId(ZZ, 'google')).toBeNull();
    expect(providers.oneTapClientId(AU, 'facebook')).toBeNull();
  });

  it('verifies a credential without asking the token endpoint, and keeps no name or picture', async () => {
    const { providers, urls } = providersOf();
    expect(await providers.verifyCredential(AU, 'google', idToken(claims()), nonce)).toEqual({
      ok: true,
      value: {
        subject: '1234567890',
        email: 'shopper@example.com',
        // Ten minutes after `iat`, and the minute of clock skew.
        deadFrom: NOW.add({ seconds: 650 }),
      },
    });
    expect(urls).not.toContain(GOOGLE_OIDC.tokenEndpoint);
  });

  it('refuses every credential while the switch is off', async () => {
    const { providers, urls } = providersOf('', registry(false));
    const result = await providers.verifyCredential(AU, 'google', idToken(claims()), nonce);
    expect(result.ok).toBe(false);
    expect(urls).toEqual([]);
  });

  it.each([
    ['another nonce', { nonce: 'replayed' }],
    ['no nonce', { nonce: undefined }],
    ['another audience', { aud: 'someone-else' }],
    ['several audiences without azp', { aud: [CLIENT.clientId, 'x'], azp: undefined }],
    ['another authorised party', { azp: 'someone-else' }],
    ['another issuer', { iss: 'https://evil.example' }],
    ['an expired token', { exp: nowSeconds - 120 }],
    ['a token from the future', { iat: nowSeconds + 600 }],
    ['a token without iat', { iat: undefined }],
    ['a token older than ten minutes', { iat: nowSeconds - 700 }],
    ['no subject', { sub: undefined }],
  ])('rejects %s', async (_name, change) => {
    expect(await verify(idToken(claims(change)))).toEqual(REJECTED);
  });

  it.each([
    ['false', false],
    ['missing', undefined],
    ['a text', 'true'],
  ])('never accepts an address whose email_verified is %s', async (_name, value) => {
    expect((await verify(idToken(claims({ email_verified: value })))).ok).toBe(false);
  });

  it('never accepts a credential without an address', async () => {
    expect((await verify(idToken(claims({ email: undefined })))).ok).toBe(false);
  });

  it('rejects another key, an unknown key id, alg none, an HMAC token and no token at all', async () => {
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const hmacHead = `${part({ alg: 'HS256', kid: 'key-1' })}.${part(claims())}`;
    const mac = createHmac('sha256', CLIENT.clientSecret).update(hmacHead).digest('base64url');
    for (const token of [
      idToken(claims(), other.privateKey),
      idToken(claims(), privateKey, 'key-9'),
      `${part({ alg: 'none', kid: 'key-1' })}.${part(claims())}.`,
      `${hmacHead}.${mac}`,
      'not-a-token',
      '',
    ]) {
      expect(await verify(token)).toEqual(REJECTED);
    }
  });

  it('keeps the two flows apart: neither accepts a token made for the other', async () => {
    const ofRedirect = idToken(claims({ nonce: redirectFlow.nonce }));
    expect(await verify(ofRedirect)).toEqual(REJECTED);
    const exchanged = await providersOf(idToken(claims())).providers.exchange(
      AU,
      'google',
      'c',
      redirectFlow,
    );
    expect(exchanged).toEqual(REJECTED);
  });

  it('refuses a credential of more than 4096 characters before it reads it', async () => {
    const { providers, urls } = providersOf();
    const long = idToken(claims({ name: 'x'.repeat(4000) }));
    expect(await providers.verifyCredential(AU, 'google', long, nonce)).toEqual(REJECTED);
    expect(urls).toEqual([]);
  });

  it('asks for the keys once at a time, and not again right after a failure', async () => {
    let now = NOW;
    let up = false;
    let fetches = 0;
    const providers = new OidcSignInProviders(
      registry(true),
      connectionsOf(CLIENT),
      { now: () => now },
      () => {
        fetches += 1;
        return Promise.resolve({
          status: up ? 200 : 503,
          text: () => Promise.resolve(JSON.stringify(JWKS)),
        });
      },
    );
    const press = (kid?: string) =>
      providers.verifyCredential(AU, 'google', idToken(claims(), privateKey, kid), nonce);
    const unavailable = { ok: false, error: 'provider.unavailable' };

    expect(await Promise.all([press(), press('a'), press('b')])).toEqual(
      Array(3).fill(unavailable),
    );
    expect(await press()).toEqual(unavailable);
    expect(fetches).toBe(1);

    up = true;
    now = NOW.add({ seconds: 10 });
    const answers = await Promise.all([press(), press('a'), press()]);
    expect(answers.map((answer) => answer.ok)).toEqual([true, false, true]);
    expect(await press('c')).toEqual(REJECTED);
    expect(fetches).toBe(2);
  });

  it('answers unavailable while the key set cannot be read', async () => {
    const down = new OidcSignInProviders(registry(true), connectionsOf(CLIENT), clock, () =>
      Promise.reject(new Error('ECONNRESET')),
    );
    expect(await down.verifyCredential(AU, 'google', idToken(claims()), nonce)).toEqual({
      ok: false,
      error: 'provider.unavailable',
    });
  });
});

describe('HmacFlowSecrets', () => {
  it('derives the One Tap nonce per Market and provider, apart from the redirect flow', () => {
    const own = new HmacFlowSecrets();
    const secret = own.issue();
    const nonce = own.oneTapNonce(secret, AU, 'google')!;
    expect(nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(own.oneTapNonce(secret, AU, 'google')).toBe(nonce);
    const flow = own.derive(secret, AU, 'google', 'sign-in')!;
    const others = [
      secret,
      flow.nonce,
      flow.state,
      flow.codeVerifier,
      own.oneTapNonce(secret, ZZ, 'google'),
      own.oneTapNonce(secret, AU, 'facebook'),
      own.oneTapNonce(own.issue(), AU, 'google'),
    ];
    expect(others).not.toContain(nonce);
    expect(own.oneTapNonce('short', AU, 'google')).toBeNull();
    expect(own.oneTapHash(nonce)).toHaveLength(32);
    expect(own.oneTapHash('short')).toBeNull();
  });

  const secrets = new HmacFlowSecrets();

  it('derives independent values, different per Market, provider and intent', () => {
    const secret = secrets.issue();
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const flow = secrets.derive(secret, AU, 'google', 'sign-in')!;
    expect(new Set([flow.state, flow.nonce, flow.codeVerifier]).size).toBe(3);
    expect(flow.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(secrets.derive(secret, AU, 'google', 'sign-in')).toEqual(flow);
    expect(secrets.derive(secret, ZZ, 'google', 'sign-in')!.state).not.toBe(flow.state);
    expect(secrets.derive(secret, AU, 'google', 'link')!.state).not.toBe(flow.state);
    expect(secrets.derive(secrets.issue(), AU, 'google', 'sign-in')!.state).not.toBe(flow.state);
  });

  it('refuses a malformed secret and compares the state exactly', () => {
    expect(secrets.derive('short', AU, 'google', 'sign-in')).toBeNull();
    const flow = secrets.derive(secrets.issue(), AU, 'google', 'sign-in')!;
    expect(secrets.stateMatches(flow, flow.state)).toBe(true);
    expect(secrets.stateMatches(flow, `${flow.state}x`)).toBe(false);
    expect(secrets.stateMatches(flow, '')).toBe(false);
  });
});
