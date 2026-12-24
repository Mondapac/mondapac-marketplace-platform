import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  recordOrderNetRevenue,
  recordPlatformCredits,
  type OrderNetRevenueDependencies,
} from './order-net-revenue-sync';
import type { PlatformCredit } from '../domain/order-net-revenue';
import type { OrderNetRevenueRead } from './ports/order-net-revenue-sources';
import type { ReadOf } from './ports/order-net-revenue-store';

// The batch path of net revenue's writes (net revenue, PR 2.1 and 2.2): the owners are read first,
// outside any unit and at most 100 ids at a time, then recorded in small units; a refused order is
// logged and passed over, and an owner that cannot answer stops it with nothing of that batch
// written. The event worker, the nightly check and the backfill are in
// test/db/reporting-net-revenue-sync.db-spec.ts.

const NOW = Temporal.Instant.from('2032-05-10T02:00:00Z');
const unavailable = { code: 'reporting.source-unavailable' as const, cause: 'payments down' };

describe.each(['AU', 'ZZ'] as const)('recording net revenue in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'mondapac'), 'system');

  const setup = (
    failAt = Number.POSITIVE_INFINITY,
    refusing: readonly string[] = [],
    unreachable: readonly string[] = [],
  ) => {
    const steps: string[] = [];
    let inUnit = false;
    let reads = 0;
    const read = <T>(ids: readonly string[], answer: (id: string) => T) => {
      if (inUnit) throw new Error('an owner was read inside a unit');
      reads += 1;
      steps.push(`read ${String(ids.length)}`);
      return Promise.resolve(reads >= failAt ? err(unavailable) : ok(ids.map(answer)));
    };
    const record = <T>(rows: readonly T[]) => {
      if (!inUnit) throw new Error('written outside a unit');
      steps.push(`write ${String(rows.length)}`);
      return rows;
    };
    const deps = {
      clock: new FixedClock(NOW),
      unitOfWork: {
        run: async (_market: unknown, work: () => Promise<unknown>) => {
          inUnit = true;
          try {
            return await work();
          } finally {
            inUnit = false;
          }
        },
      },
      sources: {
        orders: (_context: unknown, ids: readonly string[]) =>
          read(ids, (orderId) => ({ goods: { value: { orderId } } })),
      },
      orders: {
        record: (_market: unknown, rows: readonly OrderNetRevenueRead[]) => {
          const written = record(rows).map((row) => row.goods.value.orderId);
          const refused = written.find((orderId) => refusing.includes(orderId));
          if (refused !== undefined) return Promise.reject(new RangeError('refused'));
          const lost = written.find((orderId) => unreachable.includes(orderId));
          if (lost !== undefined) return Promise.reject(new Error('connection lost'));
          return Promise.resolve({
            orders: written.length,
            corrected: written.slice(0, 1),
            settled: 2,
            open: 3,
          });
        },
      },
      credits: {
        record: (_market: unknown, rows: readonly ReadOf<PlatformCredit>[]) => {
          const written = record(rows);
          return written.some(({ value }) => refusing.includes(value.creditId))
            ? Promise.reject(new RangeError('refused'))
            : Promise.resolve(written.length);
        },
      },
    } as unknown as OrderNetRevenueDependencies;
    return { deps, steps };
  };
  const ids = (count: number) => Array.from({ length: count }, (_, n) => `id-${String(n)}`);

  const credits = (count: number) =>
    ids(count).map((creditId) => ({
      value: { source: 'wallet', creditId } as PlatformCredit,
      readAt: NOW,
    }));
  const JOB = 'reporting.some-job';

  it('reads the orders before the unit, each once, and writes them in small units', async () => {
    const { deps, steps } = setup();
    expect(await recordOrderNetRevenue(deps, context, [...ids(130), 'id-0'], JOB)).toEqual(
      ok({
        orders: 130,
        corrected: ['id-0', 'id-25', 'id-50', 'id-75', 'id-100', 'id-125'],
        settled: 12,
        open: 18,
        refused: 0,
        transient: 0,
      }),
    );
    expect(steps).toEqual([
      'read 100',
      ...Array.from({ length: 4 }, () => 'write 25'),
      'read 30',
      'write 25',
      'write 5',
    ]);
  });

  it('writes a batch that fails one by one, and logs what still fails by its id', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { deps, steps } = setup(undefined, ['id-3'], ['id-26']);
    expect(await recordOrderNetRevenue(deps, context, ids(30), JOB)).toMatchObject({
      ok: true,
      value: { orders: 28, refused: 1, transient: 1 },
    });
    expect(steps.filter((step) => step === 'write 1')).toHaveLength(30);
    expect(logged.mock.calls.map(([entry]) => entry as unknown)).toEqual([
      expect.objectContaining({ job: JOB, orderId: 'id-3', refused: true, error: 'RangeError' }),
      expect.objectContaining({ job: JOB, orderId: 'id-26', refused: false, error: 'Error' }),
    ]);
    logged.mockClear();
    expect(await recordPlatformCredits(deps, context, credits(5), JOB)).toEqual({
      credits: 4,
      refused: 1,
      transient: 0,
    });
    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({ job: JOB, source: 'wallet', creditId: 'id-3' }),
    );
    logged.mockRestore();
  });

  it('stops at an owner that cannot answer, and does nothing without an id', async () => {
    const failed = setup(2);
    expect(await recordOrderNetRevenue(failed.deps, context, ids(101), JOB)).toEqual(
      err(unavailable),
    );
    expect(failed.steps.at(-1)).toBe('read 1');
    const none = setup();
    expect(await recordOrderNetRevenue(none.deps, context, [], JOB)).toMatchObject({
      ok: true,
      value: { orders: 0 },
    });
    expect(none.steps).toEqual([]);
  });
});
