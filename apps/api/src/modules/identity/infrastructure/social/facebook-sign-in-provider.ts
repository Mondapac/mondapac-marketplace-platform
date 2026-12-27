import { createHmac } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { Clock, MarketContext, Result } from '@mondapac/shared-kernel';
import type { Connections } from '../../../../platform/connections/connections';
import type { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type {
  CredentialIdentity,
  ProviderExchangeFailure,
  ProviderIdentity,
  SignInProviderFlow,
  SignInProviderName,
  SignInProviders,
} from '../../application/ports/sign-in-providers';
import { providerClientOf } from './provider-clients';
import {
  decodeJson,
  isRecord,
  providerFetch,
  requestProvider,
  type FetchLike,
  type ProviderClient,
} from './provider-http';

/**
 * Facebook Login's endpoints (developers.facebook.com, "Manually build a login flow" and "OIDC
 * token with manual flow", read December 2026). Meta retires a Graph API version about two years
 * after its release: raise the version here, in one place.
 */
const GRAPH_VERSION = 'v26.0';
export const FACEBOOK_LOGIN = Object.freeze({
  dialog: `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`,
  token: `https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`,
  debugToken: `https://graph.facebook.com/${GRAPH_VERSION}/debug_token`,
});

/** Allowed clock difference for the ID token's `exp`. */
const CLOCK_SKEW_SECONDS = 60;
/** An app-scoped user id. */
const USER_ID = /^[0-9]{1,64}$/;

/**
 * {@link SignInProviders} for Facebook Login: the authorisation-code flow with PKCE (S256) and a
 * nonce. Facebook is configured for a Market when its app is set
 * (Settings > Connections, or the server's environment) and the Market names its redirect URI (`identity.socialSignIn.facebook.redirectUri`).
 *
 * Who signed in is proven twice, both over TLS with Facebook itself: `debug_token`, called as the
 * app, says the access token is valid, was made for this app and names the user; and the ID token
 * that came with it carries the flow's nonce, this app as audience and the same user. Its
 * signature is not checked: it comes straight from the token endpoint (OpenID Connect Core
 * 3.1.3.7, point 6), and Meta documents no key set for this flow.
 *
 * No email is asked for and none is returned (`email: null`): Facebook does not say whether it
 * verified an address, so it could not open or join an account anyway. The access token is
 * dropped after the check. The app secret, the code, the tokens and the user id are never logged.
 */
export class FacebookSignInProvider implements SignInProviders {
  readonly #logger = new Logger('FacebookSignInProvider');

  constructor(
    private readonly markets: MarketRegistry,
    private readonly connections: Connections,
    private readonly clock: Clock,
    private readonly fetchImpl: FetchLike = providerFetch,
  ) {}

  configured(market: MarketContext): readonly SignInProviderName[] {
    return this.#settings(market, 'facebook') === null ? [] : ['facebook'];
  }

  authorizationUrl(
    market: MarketContext,
    provider: SignInProviderName,
    flow: SignInProviderFlow,
  ): string | null {
    const settings = this.#settings(market, provider);
    if (settings === null) return null;
    const url = new URL(FACEBOOK_LOGIN.dialog);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: settings.client.clientId,
      redirect_uri: settings.redirectUri,
      scope: 'openid',
      state: flow.state,
      nonce: flow.nonce,
      code_challenge: flow.codeChallenge,
      code_challenge_method: 'S256',
    }).toString();
    return url.toString();
  }

  /** Facebook has no One Tap window. */
  oneTapClientId(): null {
    return null;
  }

  verifyCredential(): Promise<Result<CredentialIdentity, ProviderExchangeFailure>> {
    return Promise.resolve(err('provider.unavailable'));
  }

  async exchange(
    market: MarketContext,
    provider: SignInProviderName,
    code: string,
    flow: SignInProviderFlow,
  ): Promise<Result<ProviderIdentity, ProviderExchangeFailure>> {
    const settings = this.#settings(market, provider);
    if (settings === null) return err('provider.unavailable');
    const { clientId, clientSecret } = settings.client;

    const tokens = await this.#get(market, FACEBOOK_LOGIN.token, {
      client_id: clientId,
      redirect_uri: settings.redirectUri,
      client_secret: clientSecret,
      code,
      code_verifier: flow.codeVerifier,
    });
    if (!tokens.ok) return tokens;
    const accessToken = tokens.value.access_token;
    const idToken = tokens.value.id_token;
    if (typeof accessToken !== 'string' || accessToken === '') {
      return this.#rejected(market, 'access-token');
    }
    if (typeof idToken !== 'string') return this.#rejected(market, 'id-token');

    const appToken = `${clientId}|${clientSecret}`;
    const checked = await this.#get(market, FACEBOOK_LOGIN.debugToken, {
      input_token: accessToken,
      access_token: appToken,
      // Accepted always, needed when the app turns on "Require App Secret".
      appsecret_proof: createHmac('sha256', clientSecret).update(appToken).digest('hex'),
    });
    if (!checked.ok) return checked;
    const data = checked.value.data;
    if (!isRecord(data) || data.is_valid !== true) return this.#rejected(market, 'invalid');
    if (data.app_id !== clientId) return this.#rejected(market, 'app');
    if (data.type !== undefined && data.type !== 'USER') return this.#rejected(market, 'type');
    const userId = data.user_id;
    if (typeof userId !== 'string' || !USER_ID.test(userId)) return this.#rejected(market, 'user');

    const parts = idToken.split('.');
    const claims = parts.length === 3 ? decodeJson(parts[1]!) : null;
    if (!isRecord(claims)) return this.#rejected(market, 'format');
    if (claims.aud !== clientId) return this.#rejected(market, 'aud');
    if (claims.nonce !== flow.nonce) return this.#rejected(market, 'nonce');
    if (claims.sub !== userId) return this.#rejected(market, 'sub');
    const now = this.clock.now().epochMilliseconds / 1000;
    if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_SECONDS < now) {
      return this.#rejected(market, 'exp');
    }
    return ok({ subject: userId, email: null, emailVerified: false });
  }

  /** One documented GET; 5xx is an outage, another refusal (a used or expired code) a rejection. */
  async #get(
    market: MarketContext,
    endpoint: string,
    params: Record<string, string>,
  ): Promise<Result<Record<string, unknown>, ProviderExchangeFailure>> {
    const answer = await requestProvider(
      this.fetchImpl,
      this.#logger,
      market,
      'facebook',
      `${endpoint}?${new URLSearchParams(params).toString()}`,
      { method: 'GET', headers: { accept: 'application/json' } },
    );
    if (!answer.ok) return err(answer.error);
    if (answer.value.status >= 500) return err('provider.unavailable');
    if (answer.value.status !== 200 || !isRecord(answer.value.json)) {
      return this.#rejected(market, endpoint === FACEBOOK_LOGIN.token ? 'code' : 'debug-token');
    }
    return ok(answer.value.json);
  }

  #rejected(market: MarketContext, reason: string): Result<never, ProviderExchangeFailure> {
    this.#logger.warn({
      msg: 'identity.facebook-sign-in.rejected',
      reason,
      marketId: market.marketId,
    });
    return err('provider.rejected');
  }

  #settings(
    market: MarketContext,
    provider: SignInProviderName,
  ): { readonly client: ProviderClient; readonly redirectUri: string } | null {
    if (provider !== 'facebook') return null;
    const client = providerClientOf(this.connections, market, provider);
    if (client === null) return null;
    const redirectUri = this.markets.get(market.marketId).identity.socialSignIn?.facebook
      ?.redirectUri;
    return redirectUri === undefined ? null : { client, redirectUri };
  }
}
