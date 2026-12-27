import type { MarketContext, MarketId } from '@mondapac/shared-kernel';
import type {
  BusinessRegisterLookup,
  BusinessRegisterLookups,
} from '../../application/ports/business-register-lookup';
import type { RegisterLookupPolicy } from '../../application/ports/register-lookup-policy';
import type { Connections } from '../../../../platform/connections/connections';
import type { AppConfig } from '../../../../platform/config/app-config';
import { ABR_REGISTER_ADAPTER, AbrRegisterLookup } from './abr';
import { FAKE_REGISTER_ADAPTER, FakeRegisterLookup, fakeRegisterLookupAllowed } from './fake';
import { NoneRegisterLookup } from './none';

/**
 * The adapter codes this environment has besides `none`: `abr` always, the `fake` only on an
 * explicit development or test start. The one gate both the policy's start-up check and the
 * adapter map use. Whether a Market has the access key of `abr` is {@link registerAccessKeyed}.
 */
export function availableRegisterAdapterCodes(
  environment: Pick<AppConfig, 'nodeEnv' | 'nodeEnvExplicit'>,
): ReadonlySet<string> {
  return new Set([
    ABR_REGISTER_ADAPTER,
    ...(fakeRegisterLookupAllowed(environment) ? [FAKE_REGISTER_ADAPTER] : []),
  ]);
}

/** The connection that holds the access key of `abr` (Settings > Connections, ADR-0080). */
const ABR_CONNECTION = 'abn-lookup';

/** The Market's access key as of now, or null: asked on every use, so a removed key is never used. */
const abrAccessKeyOf =
  (connections: Connections) =>
  (marketId: MarketId): string | null => {
    const state = connections.stateOf(marketId, ABR_CONNECTION);
    return state.source === 'none' ? null : state.values.get('guid');
  };

/**
 * Whether the adapter has what it needs to work in the Market now: `abr` needs the Market's access
 * key. Without it the Market is as with `none`: no call, no quota, no result, and the reviewer checks
 * the register by hand.
 */
export function registerAccessKeyed(
  connections: Connections,
): (adapter: string, marketId: MarketId) => boolean {
  return (adapter, marketId) =>
    adapter !== ABR_REGISTER_ADAPTER ||
    connections.stateOf(marketId, ABR_CONNECTION).source !== 'none';
}

/** The adapters behind {@link availableRegisterAdapterCodes}, by code. */
export function registerAdaptersOf(
  config: Pick<AppConfig, 'nodeEnv' | 'nodeEnvExplicit'>,
  connections: Connections,
): ReadonlyMap<string, BusinessRegisterLookup> {
  const adapters = new Map<string, BusinessRegisterLookup>([
    [ABR_REGISTER_ADAPTER, new AbrRegisterLookup(abrAccessKeyOf(connections))],
  ]);
  if (fakeRegisterLookupAllowed(config)) {
    adapters.set(FAKE_REGISTER_ADAPTER, new FakeRegisterLookup());
  }
  return adapters;
}

/** Market configuration names an adapter that no file implements: refused, never replaced. */
export class UnknownRegisterLookupAdapterError extends Error {
  override readonly name = 'UnknownRegisterLookupAdapterError';
  constructor(
    readonly marketId: string,
    readonly adapter: string,
  ) {
    super(
      `Market "${marketId}" names the register lookup adapter "${adapter}", which has no ` +
        'adapter in sellers/infrastructure/register-lookups/',
    );
  }
}

/**
 * {@link BusinessRegisterLookups} on the Market configuration (sellers design 4.1, 4.2): the
 * adapter a Market's settings name, by code. A Market with no register is `none` (the default).
 * The adapters are passed in, so the composition root decides which exist in this environment
 * (the `fake` only where `assertFakeRegisterLookupAllowed` passes); a name with no adapter
 * throws {@link UnknownRegisterLookupAdapterError}, which the caller turns into
 * `sellers.unavailable`: it never falls back to another adapter or Market.
 */
export class MarketConfigRegisterLookups implements BusinessRegisterLookups {
  readonly #none = new NoneRegisterLookup();

  constructor(
    private readonly policy: RegisterLookupPolicy,
    private readonly adapters: ReadonlyMap<string, BusinessRegisterLookup>,
  ) {}

  of(market: MarketContext): BusinessRegisterLookup {
    const settings = this.policy.settingsOf(market);
    if (settings.kind === 'none') return this.#none;
    const adapter = this.adapters.get(settings.adapter);
    if (adapter === undefined) {
      throw new UnknownRegisterLookupAdapterError(market.marketId, settings.adapter);
    }
    return adapter;
  }
}
