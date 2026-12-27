import { Logger } from '@nestjs/common';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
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

function registryHosting(hosted: readonly string[]): MarketRegistry {
  return new MarketRegistry(new Map([...configs].filter(([id]) => hosted.includes(id))));
}

describe('MarketConfigRegisterLookupPolicy', () => {
  const launch = 'AU';
  const synthetic = 'ZZ';

  it('answers each Market its own values, and `none` for the Market whose adapter is none', () => {
    const policy = new MarketConfigRegisterLookupPolicy(
      registryHosting(TEST_MARKET_IDS),
      new Set(['fake']),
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
      new MarketConfigRegisterLookupPolicy(registryHosting(TEST_MARKET_IDS), new Set<string>());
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
      () => new MarketConfigRegisterLookupPolicy(registryHosting([synthetic]), available),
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
    const policyWith = (accessKeys: Record<string, string>) =>
      new MarketConfigRegisterLookupPolicy(
        naming,
        availableRegisterAdapterCodes(production),
        registerAccessKeyed({ abrLookup: { accessKeys } }),
      );
    let warn: jest.SpyInstance;
    beforeEach(() => {
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => warn.mockRestore());

    it('has no register at all without its key: it starts, and nothing is ever asked', () => {
      const policy = policyWith({});
      const lookups = new MarketConfigRegisterLookups(
        policy,
        registerAdaptersOf({ ...production, abrLookup: { accessKeys: {} } }),
      );
      for (const id of [launch, synthetic]) {
        const market = testMarketContext(id, 'default');
        expect(policy.settingsOf(market)).toEqual({ kind: 'none' });
        expect(lookups.of(market).performsLookups).toBe(false);
        expect(warn).toHaveBeenCalledWith({
          msg: 'sellers.register-lookup.no-access-key',
          adapter: 'abr',
          marketId: id,
        });
      }
      expect(warn).toHaveBeenCalledTimes(2);
    });

    it('is on with its key, and only there', () => {
      const accessKeys = { [launch]: KEY };
      const policy = policyWith(accessKeys);
      const lookups = new MarketConfigRegisterLookups(
        policy,
        registerAdaptersOf({ ...production, abrLookup: { accessKeys } }),
      );
      expect(lookups.of(testMarketContext(launch, 'default')).code).toBe('abr');
      expect(lookups.of(testMarketContext(synthetic, 'default')).code).toBe('none');
      expect(JSON.stringify(warn.mock.calls)).not.toContain(KEY);
    });
  });

  it('asks for the key on every request: one that is registered later works without a restart', () => {
    let keyed = false;
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const policy = new MarketConfigRegisterLookupPolicy(
      registryHosting([synthetic]),
      availableRegisterAdapterCodes({ nodeEnv: 'test', nodeEnvExplicit: true }),
      () => keyed,
    );
    const market = testMarketContext(synthetic, 'default');
    expect(policy.settingsOf(market)).toEqual({ kind: 'none' });
    keyed = true;
    expect(policy.settingsOf(market)).toMatchObject({ kind: 'configured', adapter: 'fake' });
    keyed = false;
    expect(policy.settingsOf(market)).toEqual({ kind: 'none' });
    // Said at the start only, never once per request.
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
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
    const policy = new MarketConfigRegisterLookupPolicy(new MarketRegistry(bare), new Set());

    expect(policy.settingsOf(testMarketContext(synthetic, 'default'))).toEqual({ kind: 'none' });
  });

  it('does not check a Market this Region Stack does not host, and refuses its context', () => {
    const policy = new MarketConfigRegisterLookupPolicy(
      registryHosting([launch]),
      new Set<string>(),
    );

    expect(() => policy.settingsOf(testMarketContext(synthetic, 'default'))).toThrow(/not hosted/);
  });
});
