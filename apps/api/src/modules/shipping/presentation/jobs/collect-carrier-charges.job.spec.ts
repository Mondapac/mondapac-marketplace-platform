import { err, ok } from '@mondapac/shared-kernel';
import type { JobContext } from '../../../../platform/scheduler/job-registry';
import { intervalMsOf } from '../../../../platform/scheduler/job-registry';
import {
  COLLECT_CARRIER_CHARGES_JOB,
  collectCarrierChargesJob,
} from './collect-carrier-charges.job';

describe('shipping.collect-carrier-charges job', () => {
  const context = { market: { marketId: 'AU' } } as JobContext;

  it('runs the system use case with its own context every 15 minutes', async () => {
    const execute = jest.fn(() => Promise.resolve(ok({})));
    const job = collectCarrierChargesJob({ execute } as never);
    expect(job.name).toBe(COLLECT_CARRIER_CHARGES_JOB);
    expect(intervalMsOf(job)).toBe(900_000);
    await job.run(context);
    expect(execute).toHaveBeenCalledWith(context, {});
  });

  it('throws on a refusal, so the scheduler logs the Market run as failed', async () => {
    const execute = () => Promise.resolve(err({ code: 'shipping.carrier-unavailable' }));
    await expect(collectCarrierChargesJob({ execute } as never).run(context)).rejects.toThrow(
      'shipping.carrier-unavailable',
    );
  });
});
