import { Logger } from '@nestjs/common';
import { parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { CalculateTax } from '../application/use-cases/calculate-tax.use-case';
import type { CategoryRates } from '../application/use-cases/category-rates.use-case';
import { ReverseRefundTax } from '../application/use-cases/reverse-refund-tax.use-case';
import { ReverseRefundTaxForSystem } from '../application/use-cases/reverse-refund-tax-for-system.use-case';
import { TaxFacadeImplementation } from './tax.facade';

// The refund-tax reversal through the facade and the real gate, on both Market fixtures: every
// caller ordering has gets an answer, including the system actor its automatic cancels run as
// (expired, not ready, not collected), which the `anonymous` rule alone never admits (ops batch 2,
// `ordering.refund-tax-unavailable` with `tax.refundCredit.enabled` on).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const INPUT = {
  lines: [{ tax: 100n, quantity: 3, unitsBefore: 0, units: 1, paid: 1100n }],
  charges: [{ tax: 50n, gross: 550n, before: 0n, after: 275n }],
};
const ANSWER = { ok: true, value: { lines: [34n], charges: [25n] } };

describe.each(TEST_MARKETS)('the refund-tax reversal through the gate in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const reverse = new ReverseRefundTax(gate);
  const reverseForSystem = new ReverseRefundTaxForSystem(gate);
  const facade = new TaxFacadeImplementation(
    {} as CalculateTax,
    reverse,
    {} as CategoryRates,
    reverseForSystem,
  );
  const admin = () =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: id<'Account'>(0xad),
        sessionId: id<'Session'>(0x5e),
        sellerId: null,
      }),
    );
  const seller = () =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x5f),
        sellerId: id<'Seller'>(0x51),
      }),
    );

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it("answers the system actor (ordering's automatic cancels) through the system twin", async () => {
    await expect(
      facade.reverseRefundTax(testCallContext(market, 'system'), INPUT),
    ).resolves.toEqual(ANSWER);
  });

  it.each([
    ['an admin', admin],
    ['a seller', seller],
    ['the anonymous actor', () => testCallContext(market, 'anonymous')],
  ])('answers %s through the anonymous use case, as before', async (_who, context) => {
    await expect(facade.reverseRefundTax(context(), INPUT)).resolves.toEqual(ANSWER);
  });

  it('keeps each rule closed on its own: the twin admits only the system actor', async () => {
    for (const context of [admin(), seller(), testCallContext(market, 'anonymous')]) {
      await expect(reverseForSystem.execute(context, INPUT)).resolves.toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    }
    await expect(reverse.execute(testCallContext(market, 'system'), INPUT)).resolves.toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
  });
});
