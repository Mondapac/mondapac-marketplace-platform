import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { JobContext } from '../../../../platform/scheduler/job-registry';
import { MAX_RUN_MS } from '../../../../platform/scheduler/job-registry';
import type { RebuildOfferSalesRanks } from '../../application/use-cases/rebuild-offer-sales-ranks.use-case';
import {
  REBUILD_OFFER_SALES_RANKS_JOB,
  rebuildOfferSalesRanksJob,
} from './rebuild-offer-sales-ranks.job';

describe.each(['AU', 'ZZ'] as const)(
  'ordering.rebuild-offer-sales-ranks job in market %s',
  (code) => {
    const context = testCallContext(
      testMarketContext(code, 'default'),
      'system',
      'ranks-job-0001',
    ) as unknown as JobContext;
    const rebuild = (answer: unknown) => {
      const calls: unknown[] = [];
      const useCase = {
        execute: (c: unknown) => {
          calls.push(c);
          return Promise.resolve(answer);
        },
      } as unknown as RebuildOfferSalesRanks;
      return { job: rebuildOfferSalesRanksJob(useCase), calls };
    };

    it('is registered every 15 minutes under its name, runs at worker start with the longest lock, and runs the use case with the Market context', async () => {
      const { job, calls } = rebuild(ok({ rows: 4, orders: 9, excludedOrders: 1 }));

      expect(job.name).toBe(REBUILD_OFFER_SALES_RANKS_JOB);
      expect(job.name).toBe('ordering.rebuild-offer-sales-ranks');
      expect(job.every.total({ unit: 'minutes' })).toBe(15);
      expect(job.runAtStart).toBe(true);
      expect(job.maxRunMs).toBe(MAX_RUN_MS);
      await expect(job.run(context)).resolves.toBeUndefined();
      expect(calls).toEqual([context]);
    });

    it.each(['access.denied', 'ordering.sales-ranks-too-many'])(
      'throws on the refusal %s',
      async (reason) => {
        const { job } = rebuild(err({ code: reason }));

        await expect(job.run(context)).rejects.toThrow(reason);
      },
    );
  },
);
