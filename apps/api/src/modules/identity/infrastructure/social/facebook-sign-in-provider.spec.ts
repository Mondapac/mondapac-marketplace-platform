import { createHmac } from 'node:crypto';
import { Logger } from '@nestjs/common';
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
import { CombinedSignInProviders } from './combined-sign-in-providers';
import { FACEBOOK_LOGIN, FacebookSignInProvider } from './facebook-sign-in-provider';
import { HmacFlowSecrets } from './hmac-flow-secrets';
import { OidcSignInProviders } from './oidc-sign-in-providers';
import type { FetchLike } from './provider-http';
import { connectionsWith } from '../../../../../test/support/connections-stub';

const AU = testMarketContext('AU', 'default');
const ZZ = testMarketContext('ZZ', 'default');
const APP = { clientId: '123456789012345', clientSecret: '0123456789abcdef0123456789abcdef' };

type App = typeof APP;
/** The key store with one client in it for both providers, asked again on each use. */
const connectionsOf = (app: App | null | (() => App | null)): Connections =>
  connectionsWith((_marketId, service) => {
    const now = typeof app === 'function' ? app() : app;
    if (now === null) return { source: 'none', revision: 'none', reason: 'removed' };
    const [id, secret] =
      service === 'facebook-sign-in' ? ['app-id', 'app-secret'] : ['client-id', 'client-secret'];
    return {
      source: 'panel',
      overlap: null,
      revision: now.clientId,
      values: new ConnectionValues({ [id]: now.clientId, [secret]: now.clientSecret }),
    };
  });
const REDIRECT =
  'https://storefront.au.mondapac.test/api/identity/customer/social/facebook/callback';
const NOW = Temporal.Instant.from('2026-12-25T10:00:00Z');
const clock = { now: () => NOW };
const nowSeconds = NOW.epochMilliseconds / 1000;
const USER = '9988776655';
const ACCESS_TOKEN = 'user-access-token';

/** The test Markets, with Facebook (and Google) sign-in configured for AU only. */
function registry(): MarketRegistry {
  const configs = new Map<MarketId, MarketConfig>(
    loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS),
  );
  const au = configs.get(AU.marketId)!;
  const redirectUri = REDIRECT;
  configs.set(AU.marketId, {
    ...au,
    identity: {
      ...au.identity,
      socialSignIn: { google: { redirectUri }, facebook: { redirectUri } },
    },
  });
  const zz = configs.get(ZZ.marketId)!;
  configs.set(ZZ.marketId, { ...zz, identity: { ...zz.identity, socialSignIn: undefined } });
  return new MarketRegistry(configs);
}

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('FacebookSignInProvider (social sign-in)', () => {
  const secrets = new HmacFlowSecrets();
  const flow = secrets.derive(secrets.issue(), AU, 'facebook', 'sign-in')!;
  const claims = () => ({
    aud: APP.clientId,
    sub: USER,
    nonce: flow.nonce,
    exp: nowSeconds + 3600,
  });
  const tokensOf = (change: object = {}) => ({
    access_token: ACCESS_TOKEN,
    token_type: 'bearer',
    id_token: `${part({ alg: 'RS256' })}.${part({ ...claims(), ...change })}.c2ln`,
  });
  const checkedOf = (change: object = {}) => ({
    data: { app_id: APP.clientId, type: 'USER', is_valid: true, user_id: USER, ...change },
  });
  let warnings: jest.SpyInstance;
  beforeEach(() => {
    warnings = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warnings.mockRestore());

  /** A fake Facebook: the token endpoint answers `token`, `debug_token` answers `checked`. */
  function facebook({
    token = { status: 200, body: tokensOf() },
    checked = { status: 200, body: checkedOf() },
  }: {
    token?: { status: number; body: unknown };
    checked?: { status: number; body: unknown };
  } = {}) {
    const calls: URL[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      expect(init.method).toBe('GET');
      const target = new URL(url);
      calls.push(target);
      const answer = target.href.startsWith(FACEBOOK_LOGIN.token) ? token : checked;
      return Promise.resolve({
        status: answer.status,
        text: () => Promise.resolve(JSON.stringify(answer.body)),
      });
    };
    const provider = new FacebookSignInProvider(registry(), connectionsOf(APP), clock, fetchImpl);
    return { exchange: () => provider.exchange(AU, 'facebook', 'the-code', flow), calls };
  }
  const REJECTED = { ok: false, error: 'provider.rejected' };
  const UNAVAILABLE = { ok: false, error: 'provider.unavailable' };

  it('is configured only where the server holds the app and the Market names its redirect URI', () => {
    const on = new FacebookSignInProvider(registry(), connectionsOf(APP), clock);
    expect(on.configured(AU)).toEqual(['facebook']);
    expect(on.configured(ZZ)).toEqual([]);
    expect(on.authorizationUrl(ZZ, 'facebook', flow)).toBeNull();
    expect(on.authorizationUrl(AU, 'google', flow)).toBeNull();
    const off = new FacebookSignInProvider(registry(), connectionsOf(null), clock);
    expect(off.configured(AU)).toEqual([]);
  });

  it('uses the app as it is now, and is off once it is removed', async () => {
    let now: App | null = APP;
    const asked = jest.fn();
    const provider = new FacebookSignInProvider(
      registry(),
      connectionsOf(() => now),
      clock,
      asked,
    );
    now = { ...APP, clientId: '55555' };
    expect(provider.authorizationUrl(AU, 'facebook', flow)).toContain('client_id=55555');
    now = null;
    expect(provider.configured(AU)).toEqual([]);
    expect(provider.authorizationUrl(AU, 'facebook', flow)).toBeNull();
    expect(await provider.exchange(AU, 'facebook', 'the-code', flow)).toEqual(UNAVAILABLE);
    expect(asked).not.toHaveBeenCalled();
  });

  it('sends the person to the login dialog with state, nonce and PKCE, asking for no email', () => {
    const provider = new FacebookSignInProvider(registry(), connectionsOf(APP), clock);
    const url = new URL(provider.authorizationUrl(AU, 'facebook', flow)!);
    expect(`${url.origin}${url.pathname}`).toBe(FACEBOOK_LOGIN.dialog);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: APP.clientId,
      redirect_uri: REDIRECT,
      scope: 'openid',
      state: flow.state,
      nonce: flow.nonce,
      code_challenge: flow.codeChallenge,
      code_challenge_method: 'S256',
    });
    expect(url.toString()).not.toContain(APP.clientSecret);
    expect(url.toString()).not.toContain(flow.codeVerifier);
  });

  it('trades the code with the verifier, checks the token as the app, and names no email', async () => {
    const { exchange, calls } = facebook();

    expect(await exchange()).toEqual({
      ok: true,
      value: { subject: USER, email: null, emailVerified: false },
    });
    expect(calls).toHaveLength(2);
    expect(Object.fromEntries(calls[0]!.searchParams)).toEqual({
      client_id: APP.clientId,
      redirect_uri: REDIRECT,
      client_secret: APP.clientSecret,
      code: 'the-code',
      code_verifier: flow.codeVerifier,
    });
    const appToken = `${APP.clientId}|${APP.clientSecret}`;
    expect(`${calls[1]!.origin}${calls[1]!.pathname}`).toBe(FACEBOOK_LOGIN.debugToken);
    expect(Object.fromEntries(calls[1]!.searchParams)).toEqual({
      input_token: ACCESS_TOKEN,
      access_token: appToken,
      appsecret_proof: createHmac('sha256', APP.clientSecret).update(appToken).digest('hex'),
    });
  });

  it.each([
    ['a token that is not valid', { is_valid: false }],
    ['a token without a verdict', { is_valid: undefined }],
    ['a token made for another app', { app_id: '999999999999999' }],
    ['a token that is not a person', { type: 'PAGE' }],
    ['no user id', { user_id: undefined }],
    ['a malformed user id', { user_id: 'abc' }],
    ['another user than the ID token', { user_id: '1111111111' }],
  ])('rejects %s', async (_name, change) => {
    const { exchange } = facebook({ checked: { status: 200, body: checkedOf(change) } });
    expect(await exchange()).toEqual(REJECTED);
  });

  it.each([
    ['another nonce', { nonce: 'replayed' }],
    ['no nonce', { nonce: undefined }],
    ['another audience', { aud: '999999999999999' }],
    ['an expired ID token', { exp: nowSeconds - 120 }],
    ['no expiry', { exp: undefined }],
  ])('rejects %s', async (_name, change) => {
    const { exchange } = facebook({ token: { status: 200, body: tokensOf(change) } });
    expect(await exchange()).toEqual(REJECTED);
  });

  it('rejects an answer without an ID token, without an access token, or with a malformed one', async () => {
    for (const body of [
      { access_token: ACCESS_TOKEN },
      { id_token: tokensOf().id_token },
      { access_token: ACCESS_TOKEN, id_token: 'a.b' },
      { access_token: ACCESS_TOKEN, id_token: 'a.b.c' },
      [],
    ]) {
      expect(await facebook({ token: { status: 200, body } }).exchange()).toEqual(REJECTED);
    }
  });

  it('answers rejected for a refused code and unavailable for an outage, at both steps', async () => {
    const refused = { status: 400, body: { error: { code: 100 } } };
    const down = { status: 503, body: {} };
    expect(await facebook({ token: refused }).exchange()).toEqual(REJECTED);
    expect(await facebook({ checked: refused }).exchange()).toEqual(REJECTED);
    expect(await facebook({ token: down }).exchange()).toEqual(UNAVAILABLE);
    expect(await facebook({ checked: down }).exchange()).toEqual(UNAVAILABLE);
  });

  it('never logs the code, a token, the secret or the user, also when the request fails', async () => {
    const lost = new FacebookSignInProvider(registry(), connectionsOf(APP), clock, (url) =>
      Promise.reject(new Error(`failed: ${url}`)),
    );
    expect(await lost.exchange(AU, 'facebook', 'the-code', flow)).toEqual(UNAVAILABLE);
    await facebook({ checked: { status: 200, body: checkedOf({ is_valid: false }) } }).exchange();
    expect(warnings).toHaveBeenCalledTimes(2);
    const logged = JSON.stringify(warnings.mock.calls);
    for (const secret of ['the-code', ACCESS_TOKEN, APP.clientSecret, USER, flow.codeVerifier]) {
      expect(logged).not.toContain(secret);
    }
  });

  it('stands beside Google: each call goes to its own provider', async () => {
    const google = { clientId: 'client-123.apps.googleusercontent.com', clientSecret: 'secret-x' };
    const both = new CombinedSignInProviders([
      new FacebookSignInProvider(registry(), connectionsOf(APP), clock),
      new OidcSignInProviders(registry(), connectionsOf(google), clock),
    ]);
    expect(both.configured(AU)).toEqual(['google', 'facebook']);
    expect(both.configured(ZZ)).toEqual([]);
    expect(both.authorizationUrl(AU, 'google', flow)).toContain('https://accounts.google.com/');
    expect(both.authorizationUrl(AU, 'facebook', flow)).toContain('https://www.facebook.com/');
    expect(both.authorizationUrl(ZZ, 'facebook', flow)).toBeNull();
    expect(await both.exchange(ZZ, 'facebook', 'c', flow)).toEqual(UNAVAILABLE);
  });
});
