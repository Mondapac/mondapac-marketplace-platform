import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import type { Connections } from '../../../platform/connections/connections';
import { ConnectionValues } from '../../../platform/connections/connection-values';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { MarketConfigRegisterLookupPolicy } from './market-config-register-lookup-policy';
import {
  MarketConfigRegisterLookups,
  UnknownRegisterLookupAdapterError,
  availableRegisterAdapterCodes,
  registerAccessKeyed,
  registerAdaptersOf,
} from './register-lookups';

// The Market-configured register-lookup values and the start-up check (sellers design 4.1, 4.2;
// Hassan L3). Both Market fixtures are loaded from their files.

const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);

/** Switched on, and its adapter has all it needs. */
const ON = { on: () => true, keyed: () => true };

/** Settings > Connections holding an ABN Lookup key for the Markets named here only. */
const connectionsWith = (keys: Readonly<Record<string, string>>): Connections => ({
  stateOf: (marketId) => {
    const guid = keys[marketId];
    return guid === undefined
      ? { source: 'none', revision: 'none', reason: 'not-set' }
      : {
          source: 'panel',
          revision: guid,
          values: new ConnectionValues({ guid }),
          overlap: null,
        };
  },
  siteStateOf: () => ({ source: 'none', revision: 'none', reason: 'not-set' }),
  signedWith: () => false,
});

function registryHosting(hosted: readonly string[]): MarketRegistry {
  return new MarketRegistry(new Map([...configs].filter(([id]) => hosted.includes(id))));
}

describe('MarketConfigRegisterLookupPolicy', () => {
  const launch = 'AU';
  const synthetic = 'ZZ';

  it('answers each Market its own values, and `none` for the Market whose adapter has no key', () => {
    const policy = new MarketConfigRegisterLookupPolicy(
      registryHosting(TEST_MARKET_IDS),
      new Set(['abr', 'fake']),
      { on: () => true, keyed: (adapter) => adapter === 'fake' },
    );

    expect(policy.settingsOf(testMarketContext(launch, 'default'))).toEqual({ kind: 'none' });
    expect(policy.settingsOf(testMarketContext(synthetic, 'default'))).toMatchObject({
      kind: 'configured',
      adapter: 'fake',
      maxResultAgeDays: 7,
      perAccountLimit: 2,
    });
  });

  it('refuses to start when a hosted Market names an adapter this environment lacks', () => {
    let thrown: unknown;
    try {
      new MarketConfigRegisterLookupPolicy(
        registryHosting(TEST_MARKET_IDS),
        new Set<string>(['abr']),
        ON,
      );
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(UnknownRegisterLookupAdapterError);
    expect(thrown).toMatchObject({ marketId: synthetic, adapter: 'fake' });
  });

  it.each([
    ['production, even when set explicitly', { nodeEnv: 'production', nodeEnvExplicit: true }],
    ['development that was not set explicitly', { nodeEnv: 'development', nodeEnvExplicit: false }],
    ['test that was not set explicitly', { nodeEnv: 'test', nodeEnvExplicit: false }],
  ] as const)('never starts a Market that names the fake in %s', (_name, environment) => {
    const available = availableRegisterAdapterCodes(environment);

    expect(available.has('fake')).toBe(false);
    expect(
      () => new MarketConfigRegisterLookupPolicy(registryHosting([synthetic]), available, ON),
    ).toThrow(UnknownRegisterLookupAdapterError);
  });

  it('has the fake only on an explicit development or test start', () => {
    for (const nodeEnv of ['development', 'test'] as const) {
      expect(availableRegisterAdapterCodes({ nodeEnv, nodeEnvExplicit: true }).has('fake')).toBe(
        true,
      );
    }
  });

  describe('a Market that names `abr`', () => {
    const KEY = '0a1b2c3d-1111-2222-3333-0123456789ab';
    const production = { nodeEnv: 'production', nodeEnvExplicit: true } as const;
    /** Both Markets name `abr`, so each case also shows that one never uses the other's key. */
    const naming = new MarketRegistry(
      new Map(
        [...configs].map(([id, config]) => [
          id,
          {
            ...config,
            sellers: {
              ...config.sellers!,
              registerLookup: { ...config.sellers!.registerLookup, adapter: 'abr' },
            },
          },
        ]),
      ),
    );
    const lookupsWith = (connections: Connections, on: (marketId: string) => boolean) => {
      const policy = new MarketConfigRegisterLookupPolicy(
        naming,
        availableRegisterAdapterCodes(production),
        { on, keyed: registerAccessKeyed(connections) },
      );
      const lookups = new MarketConfigRegisterLookups(
        policy,
        registerAdaptersOf(production, connections),
      );
      return (id: string) => lookups.of(testMarketContext(id, 'default'));
    };

    it('has no register at all without its key: it starts, and nothing is ever asked', () => {
      const lookupOf = lookupsWith(connectionsWith({}), () => true);
      for (const id of [launch, synthetic]) {
        expect(lookupOf(id)).toMatchObject({ code: 'none', performsLookups: false });
      }
    });

    it('asks its register with its key, and only there', () => {
      const lookupOf = lookupsWith(connectionsWith({ [launch]: KEY }), () => true);
      expect(lookupOf(launch).code).toBe('abr');
      expect(lookupOf(synthetic).code).toBe('none');
    });

    it('is not switched on by a key', () => {
      const lookupOf = lookupsWith(
        connectionsWith({ [launch]: KEY, [synthetic]: KEY }),
        (id) => id === synthetic,
      );
      expect(lookupOf(launch).code).toBe('none');
      expect(lookupOf(synthetic).code).toBe('abr');
    });
  });

  it('asks for the switch and the key on every request: a change needs no restart', () => {
    const live = { on: false, keyed: false };
    const policy = new MarketConfigRegisterLookupPolicy(
      registryHosting([synthetic]),
      availableRegisterAdapterCodes({ nodeEnv: 'test', nodeEnvExplicit: true }),
      { on: () => live.on, keyed: () => live.keyed },
    );
    const kind = () => policy.settingsOf(testMarketContext(synthetic, 'default')).kind;
    expect(kind()).toBe('none');
    live.keyed = true;
    expect(kind()).toBe('none');
    live.on = true;
    expect(kind()).toBe('configured');
    live.keyed = false;
    expect(kind()).toBe('none');
  });

  it('shows the registered name only where the Market says so; the launch Market does not', () => {
    const configOf = (id: string) => [...configs].find(([market]) => market === id)![1];
    const shown = (id: 'AU' | 'ZZ', sellers: object) => {
      const base = configOf(id);
      const registry = new MarketRegistry(
        new Map([
          [
            id,
            {
              ...base,
              sellers: {
                ...base.sellers!,
                registerLookup: {
                  ...configOf(synthetic).sellers!.registerLookup,
                  showRegisteredName: undefined,
                  ...sellers,
                },
              },
            },
          ],
        ]) as never,
      );
      const settings = new MarketConfigRegisterLookupPolicy(
        registry,
        availableRegisterAdapterCodes({ nodeEnv: 'test', nodeEnvExplicit: true }),
        ON,
      ).settingsOf(testMarketContext(id, 'default'));
      return settings.kind === 'configured' ? settings.showsRegisteredName : settings.kind;
    };
    expect(shown(synthetic, {})).toBe(false);
    expect(shown(synthetic, { showRegisteredName: false })).toBe(false);
    expect(shown(synthetic, { showRegisteredName: true })).toBe(true);
    expect(configOf(launch).sellers!.registerLookup.showRegisteredName).toBe(false);
  });

  it('gives a hosted Market with no sellers section no register', () => {
    const bare = new Map(
      [...configs].map(([id, config]) => [id, { ...config, sellers: undefined }]),
    );
    const policy = new MarketConfigRegisterLookupPolicy(new MarketRegistry(bare), new Set(), ON);

    expect(policy.settingsOf(testMarketContext(synthetic, 'default'))).toEqual({ kind: 'none' });
  });

  it('does not check a Market this Region Stack does not host, and refuses its context', () => {
    const policy = new MarketConfigRegisterLookupPolicy(
      registryHosting([launch]),
      new Set<string>(['abr']),
      ON,
    );

    expect(() => policy.settingsOf(testMarketContext(synthetic, 'default'))).toThrow(/not hosted/);
  });
});
