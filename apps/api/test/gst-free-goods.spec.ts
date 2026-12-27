import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { lineCommission } from '../src/modules/commission-payouts/contracts';
import { reverseLine } from '../src/modules/commission-payouts/domain/reversal';
import { reverseRefundTax } from '../src/modules/tax/application/reverse-flow';
import type { TaxDependencies } from '../src/modules/tax/application/tax-dependencies';
import { CalculateTax } from '../src/modules/tax/application/use-cases/calculate-tax.use-case';
import { ConfigTaxPolicy } from '../src/modules/tax/infrastructure/config-tax-policy';
import { createUseCaseGate } from '../src/platform/authz/use-case-gate';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import { MarketRegistry } from '../src/platform/market-config/market-registry';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from './support/test-config';

// The money of one order line from the Market file to the commission, under the built-in rates:
// the rate `tax` answers (checkout freezes it on the line) is the rate the ledger takes out of the
// commission base, and a refund gives both back to the cent. A GST-free line taxed at the default rate would pay GST it does not owe, and
// a commission that is too low; so would the goods of a seller who is not registered (ADR-0073
// decision 2).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

// Written out by hand. AU prices hold the tax: $24.00 of meat has none in it and pays 15 % of
// $24.00; $11.00 of snacks holds $1.00 and pays 15 % of $10.00. ZZ adds the tax on top, so the
// price is the base (12 %) whatever the rate.
// A seller who is not registered charges no tax: the same $11.00 holds none and pays 15 % of all of
// it. Null: no period recorded, taxed as before.
const CASES = [
  { code: 'AU', category: 'gst_free', registered: true, amount: 2400n, tax: 0n, commission: 360n },
  { code: 'AU', category: 'taxable', registered: true, amount: 1100n, tax: 100n, commission: 150n },
  { code: 'AU', category: 'taxable', registered: false, amount: 1100n, tax: 0n, commission: 165n },
  { code: 'AU', category: 'taxable', registered: null, amount: 1100n, tax: 100n, commission: 150n },
  { code: 'ZZ', category: 'zz_zero', registered: true, amount: 2400n, tax: 0n, commission: 288n },
  {
    code: 'ZZ',
    category: 'zz_reduced',
    registered: true,
    amount: 2400n,
    tax: 120n,
    commission: 288n,
  },
  {
    code: 'ZZ',
    category: 'zz_standard',
    registered: true,
    amount: 2400n,
    tax: 360n,
    commission: 288n,
  },
  {
    code: 'ZZ',
    category: 'zz_standard',
    registered: false,
    amount: 2400n,
    tax: 0n,
    commission: 288n,
  },
] as const;

describe('the tax and the commission of a line under the built-in rates', () => {
  it.each(CASES)('$code $category, registered: $registered', async (example) => {
    const { code, category, registered, amount, tax, commission } = example;
    const sellerId = id<'Seller'>(0x51);
    const registration = {
      registered,
      periodId: registered === null ? null : id<'TaxRegistrationPeriod'>(0xe1),
    };
    const market = testMarketContext(code, 'default');
    const config = markets.get(market.marketId);
    const calculate = new CalculateTax(
      createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) }),
      {
        unitOfWork: new FakeUnitOfWork(),
        versions: { inForceAt: () => Promise.resolve(null) },
        policy: new ConfigTaxPolicy(markets),
        registrations: { at: () => Promise.resolve(new Map([[sellerId, registration]])) },
        ownRegistrations: { inForceAt: () => Promise.resolve(null) },
        clock: new FixedClock(Temporal.Instant.from('2026-12-25T10:00:00Z')),
      } as unknown as TaxDependencies,
    );
    const customer = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
    );
    const taxInclusive = config.pricesIncludeTax;

    const answer = await calculate.execute(customer, {
      lines: [
        { amount, taxInclusive, categoryCode: category, supplier: { kind: 'seller', sellerId } },
      ],
    });
    if (!answer.ok) throw new Error(answer.error.code);
    const line = answer.value.lines[0]!;
    expect(line.tax).toBe(tax);

    const ledger = lineCommission({
      amount,
      taxInclusive,
      taxBps: line.rateBps,
      rateBps: config.commissionPayouts!.defaultRateBps,
    });
    expect(ledger.commission).toBe(commission);

    // The refund, in two parts of a line of three units: from the frozen values, all of it back.
    const parts = [
      { unitsBefore: 0, units: 1 },
      { unitsBefore: 1, units: 2 },
    ];
    const back = parts.map(({ unitsBefore, units }) => {
      const taxBack = reverseRefundTax({
        lines: [
          { tax: line.tax, quantity: 3, unitsBefore, units, paid: taxInclusive ? amount : null },
        ],
        charges: [],
      });
      if (!taxBack.ok) throw new Error(taxBack.error.code);
      const rows = reverseLine(
        { sale: amount, commission: ledger.commission, commissionBase: ledger.base },
        unitsBefore,
        units,
        3,
      );
      return { tax: taxBack.value.lines[0]!, commission: rows.commission };
    });
    expect(back[0]!.tax + back[1]!.tax).toBe(tax);
    expect(back[0]!.commission + back[1]!.commission).toBe(commission);
  });
});
