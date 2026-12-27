import { Logger } from '@nestjs/common';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { openGate } from '../../../../../test/support/system-only-denial';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { parseMarketDay } from '../../domain/facts';
import type { RegistrationWarningRule, SellerTaxDay } from '../../domain/registration-warning';
import type { SellerTaxReader } from '../ports/seller-tax-reader';
import { ViewSellerRegistrationWarning } from './view-seller-registration-warning.use-case';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

const testMarkets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('ViewSellerRegistrationWarning in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const configured = testMarkets.get(market.marketId);
  const currency = configured.defaultCurrency;
  // Each Market's own starting rule.
  const RULE = configured.tax!.sellerRegistrationWarning as RegistrationWarningRule;
  const OWN = id<'Seller'>(0xa3);
  const reached = (): SellerTaxDay => ({
    ...{ day: parseMarketDay('2026-06-01'), kind: 'sale', status: 'not-registered' },
    ...{ taxable: 0n, taxFree: 0n, unrecorded: 0n, tax: 0n },
    unregistered: BigInt(RULE.thresholdMinor),
  });
  let rule: () => Promise<RegistrationWarningRule | null>;
  let registered: () => Promise<boolean | null>;
  let sellerZone: string | null;
  let rows: () => Promise<readonly SellerTaxDay[]>;
  let asked: unknown[][];
  let units: { readonly readOnly?: boolean }[];
  let open = false;

  const outside = <T>(read: () => Promise<T>) => {
    // The other modules open units of their own, and units do not nest.
    if (open) throw new Error('asked inside a unit');
    return read();
  };
  const build = () =>
    new ViewSellerRegistrationWarning(openGate(), {
      unitOfWork: {
        run: async (_: unknown, work: () => Promise<unknown>, options: { readOnly?: boolean }) => {
          units.push(options);
          open = true;
          try {
            return await work();
          } finally {
            open = false;
          }
        },
      } as unknown as UnitOfWork,
      reader: {
        groups: () => Promise.reject(new Error('every seller`s figures')),
        sellerDays: (...args) => {
          asked.push(args);
          return rows();
        },
      } satisfies SellerTaxReader,
      sources: {
        rule: () => outside(() => rule()),
        registered: (_, sellerId) => {
          expect(sellerId).toBe(OWN);
          return outside(() => registered());
        },
        zoneOf: () => outside(() => Promise.resolve(sellerZone)),
      },
      zone: { zoneOf: () => 'Pacific/Honolulu', currencyOf: () => currency },
      // The 22nd east of UTC+0:30, still the 21st in Honolulu.
      clock: new FixedClock(Temporal.Instant.from('2026-11-21T23:30:00Z')),
    });
  const as = (population: 'seller' | 'customer' | 'admin'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(0xa1),
        sessionId: id(0xa2),
        sellerId: population === 'seller' ? OWN : null,
      }),
    );
  const NONE = { ok: true, value: { currency, warning: null } };

  beforeEach(() => {
    rule = () => Promise.resolve(RULE);
    registered = () => Promise.resolve(false);
    sellerZone = 'Australia/Brisbane';
    rows = () => Promise.resolve([reached()]);
    asked = [];
    units = [];
  });

  it('reads only the session`s seller, 12 months in its own zone, in a read-only unit', async () => {
    expect(await build().execute(as('seller'), {})).toMatchObject({
      ok: true,
      value: { currency, warning: { state: 'reached', threshold: BigInt(RULE.thresholdMinor) } },
    });
    const period = { from: '2025-11-23', to: '2026-11-22' };
    expect(asked).toEqual([[market, OWN, currency, period]]);
    expect(units).toEqual([{ readOnly: true }]);
  });

  it('uses the Market`s zone for a seller without one', async () => {
    sellerZone = null;
    await build().execute(as('seller'), {});
    expect(asked[0]?.[3]).toEqual({ from: '2025-11-22', to: '2026-11-21' });
  });

  it('says nothing to a registered seller, or without a rule, and reads no sales then', async () => {
    registered = () => Promise.resolve(true);
    expect(await build().execute(as('seller'), {})).toEqual(NONE);
    registered = () => Promise.resolve(false);
    rule = () => Promise.resolve(null);
    expect(await build().execute(as('seller'), {})).toEqual(NONE);
    expect(asked).toEqual([]);
  });

  it('warns a seller whose registration nobody knows', async () => {
    registered = () => Promise.resolve(null);
    expect(await build().execute(as('seller'), {})).toMatchObject({
      value: { warning: { state: 'reached' } },
    });
  });

  it('answers no warning below the limit', async () => {
    rows = () => Promise.resolve([]);
    expect(await build().execute(as('seller'), {})).toEqual(NONE);
  });

  it.each(['rule', 'registration', 'sales'])(
    'is unavailable, never "no warning", when the %s cannot be read, and logs the class only',
    async (what) => {
      const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const fail = () => Promise.reject(new Error('secret 7500000'));
      if (what === 'rule') rule = fail;
      if (what === 'registration') registered = fail;
      if (what === 'sales') rows = fail;
      expect(await build().execute(as('seller'), {})).toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
      expect(logged).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(logged.mock.calls)).not.toMatch(/secret|7500000/);
      logged.mockRestore();
    },
  );

  it.each(['customer', 'admin'] as const)('refuses a %s session before any read', async (who) => {
    expect(await build().execute(as(who), {})).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(asked).toEqual([]);
  });
});
