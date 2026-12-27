import type { MarketContext } from '@mondapac/shared-kernel';
import type { Connections } from '../../../../platform/connections/connections';
import type { SignInProviderName } from '../../application/ports/sign-in-providers';
import type { ProviderClient } from './provider-http';

/** The connection that holds each provider's client (Settings > Connections, ADR-0080). */
const CONNECTION_OF: Readonly<
  Record<
    SignInProviderName,
    { readonly service: string; readonly id: string; readonly secret: string }
  >
> = Object.freeze({
  google: { service: 'google-sign-in', id: 'client-id', secret: 'client-secret' },
  facebook: { service: 'facebook-sign-in', id: 'app-id', secret: 'app-secret' },
});

/**
 * The provider's client as of now, or null: then the provider is off. Ask at each use and keep
 * nothing, so that a removed or replaced key counts at once.
 */
export function providerClientOf(
  connections: Connections,
  market: MarketContext,
  provider: SignInProviderName,
): ProviderClient | null {
  const { service, id, secret } = CONNECTION_OF[provider];
  const state = connections.stateOf(market.marketId, service);
  return state.source === 'none'
    ? null
    : { clientId: state.values.get(id), clientSecret: state.values.get(secret) };
}
