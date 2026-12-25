import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { Logger } from '@nestjs/common';
import type { JobContext } from '../../../../platform/scheduler/job-registry';
import type { CancelUnreadyOrders } from '../../application/use-cases/cancel-unready-orders.use-case';
import { CANCEL_UNREADY_ORDERS_JOB, cancelUnreadyOrdersJob } from './cancel-unready-orders.job';

describe.each(['AU', 'ZZ'] as const)('ordering.cancel-unready-orders job in market %s', (code) => {
  const context = testCallContext(
    testMarketContext(code, 'default'),
    'system',
    'expire-job-0001',
  ) as unknown as JobContext;
  const job = (answer: unknown) => {
    const calls: unknown[] = [];
    const useCase = {
      execute: (c: unknown, input: unknown) => {
        calls.push([c, input]);
        return Promise.resolve(answer);
      },
    } as unknown as CancelUnreadyOrders;
    return { definition: cancelUnreadyOrdersJob(useCase), calls };
  };
  const none = { expired: 0, answered: 0, skipped: [] };
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;
  beforeEach(() => {
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('runs every 5 minutes with the scheduler context unchanged and an empty input', async () => {
    const { definition, calls } = job(ok(none));
    expect(definition.name).toBe(CANCEL_UNREADY_ORDERS_JOB);
    expect(definition.every.total('minutes')).toBe(5);
    await definition.run(context);
    expect(calls).toEqual([[context, {}]]);
  });

  it('logs nothing when no order was due', async () => {
    await job(ok(none)).definition.run(context);
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs what it expired, and warns once per order left for the next run', async () => {
    await job(ok({ ...none, expired: 2, answered: 1 })).definition.run(context);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: CANCEL_UNREADY_ORDERS_JOB,
        cancelled: 2,
        answered: 1,
        marketId: code,
      }),
    );
    await job(
      ok({
        ...none,
        skipped: [
          { sellerOrderId: 's1', code: 'ordering.refund-in-progress' },
          { sellerOrderId: 's2', code: 'conflict.retry' },
        ],
      }),
    ).definition.run(context);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: 'ordering.ready-deadline.skipped',
        sellerOrderId: 's1',
        code: 'ordering.refund-in-progress',
      }),
    );
  });

  it('warns while sellers cannot answer their orders', async () => {
    await job(ok({ ...none, heldUnreadable: 3 })).definition.run(context);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: 'ordering.ready-deadline.unreadable',
        held: 3,
        marketId: code,
      }),
    );
    expect(log).not.toHaveBeenCalled();
  });

  it('fails the run when the use case refuses it', async () => {
    await expect(job(err({ code: 'access.denied' })).definition.run(context)).rejects.toThrow(
      CANCEL_UNREADY_ORDERS_JOB,
    );
  });
});
