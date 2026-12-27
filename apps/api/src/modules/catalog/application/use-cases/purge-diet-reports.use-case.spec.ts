import { FakeRetentionPeriods } from '../../../../../test/support/fake-retention-periods';
import { Temporal, ok } from '@mondapac/shared-kernel';
import type { Clock, MarketContext } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { DietReportRepository } from '../ports/diet-review';
import {
  DIET_REPORT_PURGE_BATCH,
  DIET_REPORT_PURGE_MAX_BATCHES,
  PurgeDietReports,
} from './purge-diet-reports.use-case';

// The purge's loop: units of 500 until a short one, at most 20 units a run, and a failed unit
// fails the run (the units before it stay committed; the next run goes on).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

describe.each(TEST_MARKET_IDS)('catalog.purge-diet-reports loop in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const clock: Clock = { now: () => Temporal.Instant.from('2026-12-20T00:00:00Z') };

  function run(
    stored: number,
    failOn: number | null = null,
    retention = new FakeRetentionPeriods(),
  ) {
    let left = stored;
    let units = 0;
    const unitOfWork = {
      run: async (_market: MarketContext, work: () => Promise<unknown>) => {
        units += 1;
        if (units === failOn) throw new Error('unit failed');
        return work();
      },
    } as unknown as UnitOfWork;
    const dietReports = {
      purgeBefore: (_m: MarketContext, before: Temporal.Instant, limit: number) => {
        expect(before.toString()).toBe('2024-12-19T00:00:00Z');
        const deleted = Math.min(left, limit);
        left -= deleted;
        return Promise.resolve(deleted);
      },
    } as unknown as DietReportRepository;
    const purge = new PurgeDietReports(gate, { unitOfWork, dietReports, retention, clock });
    return {
      result: purge.execute(testCallContext(market, 'system'), {}),
      units: () => units,
    };
  }

  it('runs units until a short one', async () => {
    const one = run(DIET_REPORT_PURGE_BATCH + 1);
    expect(await one.result).toEqual(ok({ deleted: DIET_REPORT_PURGE_BATCH + 1 }));
    expect(one.units()).toBe(2);
    const none = run(0);
    expect(await none.result).toEqual(ok({ deleted: 0 }));
    expect(none.units()).toBe(1);
  });

  it('stops at the most units a run takes', async () => {
    const many = run(DIET_REPORT_PURGE_BATCH * (DIET_REPORT_PURGE_MAX_BATCHES + 5));
    expect(await many.result).toEqual(
      ok({ deleted: DIET_REPORT_PURGE_BATCH * DIET_REPORT_PURGE_MAX_BATCHES }),
    );
    expect(many.units()).toBe(DIET_REPORT_PURGE_MAX_BATCHES);
  });

  it('fails the run at a failed unit (the scheduler logs it; the next run goes on)', async () => {
    const failing = run(DIET_REPORT_PURGE_BATCH * 3, 2);
    await expect(failing.result).rejects.toThrow('unit failed');
    expect(failing.units()).toBe(2);
  });

  it('deletes nothing on hold, and asks again before every unit', async () => {
    const held = new FakeRetentionPeriods();
    held.held.add('diet-reports');
    const none = run(DIET_REPORT_PURGE_BATCH * 3, null, held);
    expect(await none.result).toEqual(ok({ deleted: 0 }));
    expect(none.units()).toBe(0);
    const free = new FakeRetentionPeriods();
    await run(DIET_REPORT_PURGE_BATCH + 1, null, free).result;
    expect(free.asked).toEqual(['diet-reports', 'diet-reports']);
  });
});
