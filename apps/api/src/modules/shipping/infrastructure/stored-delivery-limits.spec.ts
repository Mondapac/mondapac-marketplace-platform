import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { deliveryLimitsOf, MemoryLimits } from '../../../../test/support/dated-limits-fake';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { MINIMUM_ORDER_LIMITS } from '../../sellers/domain/minimum-order';
import { DELIVERY_LIMITS, type DeliveryLimit } from '../domain/delivery-limits';
import { deliveryLimitOfFile } from './stored-delivery-limits';

// The delivery limits as shipping reads them: the change in force, else the Market file, whose values
// must fit the hard limits, which the database repeats.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const rowId = parseId('01990000-0000-7000-8000-000000000001');

describe.each([['AU'], ['ZZ']] as const)('delivery limits in market %s', (code) => {
  const market = testMarketContext(code, 'default');

  it('starts from Market file values that fit the hard limits', () => {
    for (const { setting, min, max } of DELIVERY_LIMITS) {
      const amount = deliveryLimitOfFile(markets, market, setting);
      expect(amount).not.toBeNull();
      expect(amount! >= min && amount! <= max).toBe(true);
    }
    const { sellers } = markets.get(market.marketId);
    const [{ min, max }] = MINIMUM_ORDER_LIMITS;
    const highest = BigInt(sellers!.minimumOrderMax);
    expect(highest >= min && highest <= max).toBe(true);
  });

  it('gives the change in force of each limit, and the file value of the others', async () => {
    const limits = new MemoryLimits<DeliveryLimit>();
    const before = await deliveryLimitsOf(markets, limits).inForce(market);
    if (!rowId.ok) throw new Error('bad id');
    const at = Temporal.Instant.from('2026-01-01T00:00:00Z');
    await limits.insert(market, {
      id: rowId.value as Id<'LimitVersion'>,
      setting: 'zoom2u-max-order',
      amount: 777n,
      amountBefore: 1000n,
      supersedesId: null,
      reason: 'The new contract.',
      requestedAt: at,
      requestedBy: rowId.value as unknown as Id<'Account'>,
      needsApproval: false,
      approvedAt: null,
      approvedBy: null,
      startsAt: at,
      cancelledAt: null,
      cancelledBy: null,
      cancelReason: null,
    });
    const after = await deliveryLimitsOf(markets, limits).inForce(market);
    expect(after).toEqual({
      ...before,
      maxOrderValueMinor: new Map([...before.maxOrderValueMinor, ['zoom2u', 777n]]),
    });
  });

  it('throws when the changes cannot be read, never the file value', async () => {
    const limits = new MemoryLimits<DeliveryLimit>();
    limits.failure = new Error('database down');
    await expect(deliveryLimitsOf(markets, limits).inForce(market)).rejects.toThrow('down');
  });
});

it('has the hard limits of the code in the database CHECKs', () => {
  const root = join(__dirname, '../../../../../../prisma/migrations');
  const folder = readdirSync(root).find((name) => name.endsWith('_delivery_limit_versions'))!;
  const sql = readFileSync(join(root, folder, 'migration.sql'), 'utf8');
  const found = [...sql.matchAll(/WHEN '([a-z0-9-]+)' THEN "amount" BETWEEN (\d+) AND (\d+)/g)];
  expect(found.map(([, setting, min, max]) => [setting, BigInt(min!), BigInt(max!)])).toEqual(
    [...DELIVERY_LIMITS, ...MINIMUM_ORDER_LIMITS].map(({ setting, min, max }) => [
      setting,
      min,
      max,
    ]),
  );
});
