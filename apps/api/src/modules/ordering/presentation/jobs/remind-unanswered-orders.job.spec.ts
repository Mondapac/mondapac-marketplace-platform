import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { Logger } from '@nestjs/common';
import type { JobContext } from '../../../../platform/scheduler/job-registry';
import type { RemindUnansweredOrders } from '../../application/use-cases/remind-unanswered-orders.use-case';
import {
  REMIND_UNANSWERED_ORDERS_JOB,
  remindUnansweredOrdersJob,
} from './remind-unanswered-orders.job';

describe.each(['AU', 'ZZ'] as const)(
  'ordering.remind-unanswered-orders job in market %s',
  (code) => {
    const context = testCallContext(
      testMarketContext(code, 'default'),
      'system',
      'remind-job-0001',
    ) as unknown as JobContext;
    const job = (answer: unknown) => {
      const calls: unknown[] = [];
      const useCase = {
        execute: (c: unknown, input: unknown) => {
          calls.push([c, input]);
          return Promise.resolve(answer);
        },
      } as unknown as RemindUnansweredOrders;
      return { definition: remindUnansweredOrdersJob(useCase), calls };
    };
    let warn: jest.SpyInstance;
    beforeEach(() => {
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('runs every minute with the scheduler context unchanged and an empty input', async () => {
      const { definition, calls } = job(ok({ reminded: 0, skippedAnswered: 0, skipped: [] }));
      expect(definition.name).toBe(REMIND_UNANSWERED_ORDERS_JOB);
      expect(definition.every.total({ unit: 'minutes' })).toBe(1);
      await definition.run(context);
      expect(calls).toEqual([[context, {}]]);
    });

    it('warns about each order left for the next run', async () => {
      const { definition } = job(
        ok({
          reminded: 0,
          skippedAnswered: 0,
          skipped: [{ sellerOrderId: 'so-1', code: 'ordering.reminder-event-refused' }],
        }),
      );
      await definition.run(context);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'ordering.acceptance-reminder.skipped',
          marketId: code,
          sellerOrderId: 'so-1',
        }),
      );
    });

    it('fails the run when the use case is refused', async () => {
      const { definition } = job(err({ code: 'access.denied' }));
      await expect(definition.run(context)).rejects.toThrow(REMIND_UNANSWERED_ORDERS_JOB);
    });
  },
);
