import { err } from '@mondapac/shared-kernel';
import type { MarketContext, Result } from '@mondapac/shared-kernel';
import {
  SIGN_IN_PROVIDERS,
  type CredentialIdentity,
  type ProviderExchangeFailure,
  type ProviderIdentity,
  type SignInProviderFlow,
  type SignInProviderName,
  type SignInProviders,
} from '../../application/ports/sign-in-providers';

/** {@link SignInProviders} over one adapter per kind of provider: each call goes to its own. */
export class CombinedSignInProviders implements SignInProviders {
  constructor(private readonly adapters: readonly SignInProviders[]) {}

  /** In the order of {@link SIGN_IN_PROVIDERS}, which is the order of the site's buttons. */
  configured(market: MarketContext): readonly SignInProviderName[] {
    return SIGN_IN_PROVIDERS.filter((provider) => this.#of(market, provider) !== undefined);
  }

  authorizationUrl(
    market: MarketContext,
    provider: SignInProviderName,
    flow: SignInProviderFlow,
  ): string | null {
    return this.#of(market, provider)?.authorizationUrl(market, provider, flow) ?? null;
  }

  exchange(
    market: MarketContext,
    provider: SignInProviderName,
    code: string,
    flow: SignInProviderFlow,
  ): Promise<Result<ProviderIdentity, ProviderExchangeFailure>> {
    const adapter = this.#of(market, provider);
    if (adapter === undefined) return Promise.resolve(err('provider.unavailable'));
    return adapter.exchange(market, provider, code, flow);
  }

  oneTapClientId(market: MarketContext, provider: SignInProviderName): string | null {
    return this.#of(market, provider)?.oneTapClientId(market, provider) ?? null;
  }

  verifyCredential(
    market: MarketContext,
    provider: SignInProviderName,
    credential: string,
    nonce: string,
  ): Promise<Result<CredentialIdentity, ProviderExchangeFailure>> {
    const adapter = this.#of(market, provider);
    if (adapter === undefined) return Promise.resolve(err('provider.unavailable'));
    return adapter.verifyCredential(market, provider, credential, nonce);
  }

  #of(market: MarketContext, provider: SignInProviderName): SignInProviders | undefined {
    return this.adapters.find((adapter) => adapter.configured(market).includes(provider));
  }
}
