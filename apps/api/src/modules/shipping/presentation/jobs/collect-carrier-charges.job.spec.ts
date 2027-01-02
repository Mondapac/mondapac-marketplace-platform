import { err, ok } from '@mondapac/shared-kernel';
import type { JobContext } from '../../../../platform/scheduler/job-registry';
import { intervalMsOf } from '../../../../platform/scheduler/job-registry';
import {
  carrierChargesJobs,
  COLLECT_CARRIER_CHARGES_JOB,
  RECHECK_CARRIER_CHARGES_JOB,
} from './collect-carrier-charges.job';

describe('the jobs that read the charges of a courier', () => {
  const context = { market: { marketId: 'AU' } } as JobContext;

  it('go on every 15 minutes, and read the last days again once a day', async () => {
    const execute = jest.fn(() => Promise.resolve(ok({})));
    const jobs = carrierChargesJobs({ execute } as never);
    expect(jobs.map((job) => [job.name, intervalMsOf(job)])).toEqual([
      [COLLECT_CARRIER_CHARGES_JOB, 900_000],
      [RECHECK_CARRIER_CHARGES_JOB, 86_400_000],
    ]);
    for (const job of jobs) await job.run(context);
    expect(execute).toHaveBeenNthCalledWith(1, context, { recheck: false });
    expect(execute).toHaveBeenNthCalledWith(2, context, { recheck: true });
  });

  it('throw on a refusal, so the scheduler logs the Market run as failed', async () => {
    const execute = () => Promise.resolve(err({ code: 'shipping.carrier-unavailable' }));
    for (const job of carrierChargesJobs({ execute } as never)) {
      await expect(job.run(context)).rejects.toThrow('shipping.carrier-unavailable');
    }
  });
});
