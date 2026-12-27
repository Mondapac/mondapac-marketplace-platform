import { Logger } from '@nestjs/common';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import { FACEBOOK_LOGIN } from '../../../modules/identity/infrastructure/social/facebook-sign-in-provider';
import { GOOGLE_OIDC } from '../../../modules/identity/infrastructure/social/oidc-sign-in-providers';
import type { AppConfig } from '../../config/app-config';
import type { MarketConfig } from '../../market-config/market-config';
import type { ConnectionFetch } from '../connection-check';
import { connectionIssues, type ConnectionService } from '../connection-service';
import { FACEBOOK_SIGN_IN_CONNECTION } from './facebook-sign-in';
import { GOOGLE_SIGN_IN_CONNECTION } from './google-sign-in';
import { testerWith } from '../../../../test/support/connection-tester';

// The keys of buyer sign-in (Connections PR 3): their form, the environment they replace, and what the
// written answers of Google and Facebook mean. Every value is invented; nothing reaches a network.

const GOOGLE = {
  'client-id': '123456789012-abc123def456.apps.googleusercontent.com',
  'client-secret': 'made-up_canary-secret-0123',
};
const FACEBOOK = {
  'app-id': '123456789012345',
  'app-secret': '0123456789abcdef0123456789abcdef',
};
const { marketId } = testMarketContext('AU', 'default');

describe('the keys of buyer sign-in', () => {
  let logged: unknown[][];
  beforeEach(() => {
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...line) => void logged.push(line));
    }
  });
  afterEach(() => jest.restoreAllMocks());

  async function tested(
    service: ConnectionService,
    values: Record<string, string>,
    answer: [status: number, body: unknown] | Error,
  ) {
    const calls: Parameters<ConnectionFetch>[] = [];
    const outcome = await testerWith((...call) => {
      calls.push(call);
      if (answer instanceof Error) return Promise.reject(answer);
      const [status, body] = answer;
      return Promise.resolve(
        new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
      );
    }).test(service, marketId, values);
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0]!;
    expect(JSON.stringify(logged)).not.toContain(Object.values(values)[1]);
    return { outcome, url: new URL(url), init };
  }

  it('tests Google with a token that cannot exist, the secret in the body only', async () => {
    const { outcome, url, init } = await tested(GOOGLE_SIGN_IN_CONNECTION, GOOGLE, [
      400,
      { error: 'invalid_grant', error_description: 'Bad Request' },
    ]);
    expect(outcome).toBe('working');
    expect(url.href).toBe(GOOGLE_OIDC.tokenEndpoint);
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'mondapac-connection-test',
      client_id: GOOGLE['client-id'],
      client_secret: GOOGLE['client-secret'],
    });
  });

  it.each<[string, [number, unknown] | Error, string]>([
    ['an unknown client or a wrong secret', [401, { error: 'invalid_client' }], 'refused'],
    ['a deleted client', [401, { error: 'deleted_client' }], 'refused'],
    ['another error', [400, { error: 'invalid_request' }], 'no-answer'],
    ['a policy of the client', [400, { error: 'unauthorized_client' }], 'no-answer'],
    ['an outage', [503, 'Service Unavailable'], 'no-answer'],
    ['an answer that is not an object', [400, 'null'], 'no-answer'],
    ['no answer', new Error(`no route with ${GOOGLE['client-secret']}`), 'no-answer'],
  ])('reads Google: %s', async (_name, answer, outcome) => {
    expect((await tested(GOOGLE_SIGN_IN_CONNECTION, GOOGLE, answer)).outcome).toBe(outcome);
  });

  it('tests Facebook with a token of the app itself, in the version the sign-in uses', async () => {
    const { outcome, url, init } = await tested(FACEBOOK_SIGN_IN_CONNECTION, FACEBOOK, [
      200,
      { access_token: 'app-token', token_type: 'bearer' },
    ]);
    expect(outcome).toBe('working');
    expect(url.origin + url.pathname).toBe(FACEBOOK_LOGIN.token);
    expect(init).toMatchObject({ method: 'GET', redirect: 'error' });
    expect(Object.fromEntries(url.searchParams)).toEqual({
      grant_type: 'client_credentials',
      client_id: FACEBOOK['app-id'],
      client_secret: FACEBOOK['app-secret'],
    });
  });

  const error = (code: number, message: string): [number, unknown] => [
    400,
    { error: { message, type: 'OAuthException', code } },
  ];
  it.each<[string, [number, unknown] | Error, string]>([
    ['a wrong secret', error(1, 'Error validating client secret.'), 'refused'],
    ['an unknown app', error(101, 'Error validating application.'), 'refused'],
    ['its general error', error(1, 'An unknown error occurred'), 'no-answer'],
    ['too many calls', error(4, 'Application request limit reached'), 'no-answer'],
    ['a yes without a token', [200, {}], 'no-answer'],
    ['an error that is not an object', [400, { error: 'x' }], 'no-answer'],
    ['an error page', [500, '<html>client secret</html>'], 'no-answer'],
    ['no answer', new Error(`no route with ${FACEBOOK['app-secret']}`), 'no-answer'],
  ])('reads Facebook: %s', async (_name, answer, outcome) => {
    expect((await tested(FACEBOOK_SIGN_IN_CONNECTION, FACEBOOK, answer)).outcome).toBe(outcome);
  });

  it('takes the forms Google and Facebook give, and nothing else', () => {
    expect(connectionIssues(GOOGLE_SIGN_IN_CONNECTION, GOOGLE)).toEqual([]);
    expect(connectionIssues(FACEBOOK_SIGN_IN_CONNECTION, FACEBOOK)).toEqual([]);
    const paths = (service: ConnectionService, values: Record<string, string>) =>
      connectionIssues(service, values).map(({ path }) => path);
    // The secret pasted as the id, and the id as the secret.
    expect(
      paths(GOOGLE_SIGN_IN_CONNECTION, {
        'client-id': GOOGLE['client-secret'],
        'client-secret': GOOGLE['client-id'],
      }),
    ).toEqual(['client-id', 'client-secret']);
    expect(
      paths(FACEBOOK_SIGN_IN_CONNECTION, {
        'app-id': FACEBOOK['app-secret'],
        'app-secret': `${FACEBOOK['app-secret']}\n`,
      }),
    ).toEqual(['app-id', 'app-secret']);
  });

  it('takes over what the server already has, the same for every Market', () => {
    const config = {
      googleSignIn: { clientId: GOOGLE['client-id'], clientSecret: GOOGLE['client-secret'] },
      facebookSignIn: null,
    } as unknown as AppConfig;
    for (const code of TEST_MARKETS) {
      const market = testMarketContext(code, 'default');
      expect(GOOGLE_SIGN_IN_CONNECTION.serverValues(config, market.marketId)).toEqual(GOOGLE);
      expect(FACEBOOK_SIGN_IN_CONNECTION.serverValues(config, market.marketId)).toBeNull();
    }
    const facebookSignIn = {
      clientId: FACEBOOK['app-id'],
      clientSecret: FACEBOOK['app-secret'],
    };
    expect(
      FACEBOOK_SIGN_IN_CONNECTION.serverValues({ ...config, facebookSignIn }, marketId),
    ).toEqual(FACEBOOK);
  });

  it("answers the Market's redirect address, or null where it has none", () => {
    const redirectUri = 'https://shop.example/api/callback';
    const market = { identity: { socialSignIn: { google: { redirectUri } } } } as MarketConfig;
    expect(GOOGLE_SIGN_IN_CONNECTION.callbackAddress!(market)).toBe(redirectUri);
    expect(FACEBOOK_SIGN_IN_CONNECTION.callbackAddress!(market)).toBeNull();
    expect(GOOGLE_SIGN_IN_CONNECTION.callbackAddress!({ identity: {} } as MarketConfig)).toBeNull();
  });
});
