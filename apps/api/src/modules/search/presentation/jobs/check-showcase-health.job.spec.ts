import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { JobContext } from '../../../../platform/scheduler/job-registry';
import { MAX_RUN_MS } from '../../../../platform/scheduler/job-registry';
import type { CheckShowcaseHealth } from '../../application/use-cases/check-showcase-health.use-case';
import { CHECK_SHOWCASE_HEALTH_JOB, checkShowcaseHealthJob } from './check-showcase-health.job';

describe.each(['AU', 'ZZ'] as const)('search.check-showcase-health job in market %s', (code) => {
  const context = testCallContext(
    testMarketContext(code, 'default'),
    'system',
    'health-job-0001',
  ) as unknown as JobContext;
  const check = (answer: unknown) => {
    const calls: unknown[] = [];
    const useCase = {
      execute: (c: unknown) => {
        calls.push(c);
        return Promise.resolve(answer);
      },
    } as unknown as CheckShowcaseHealth;
    return { job: checkShowcaseHealthJob(useCase), calls };
  };

  it('is registered every 15 minutes under its name, runs at worker start, and runs the use case with the Market context', async () => {
    const { job, calls } = check(
      ok({ checked: 3, skipped: 1, fallback: 1, hidden: 1, recorded: 3 }),
    );

    expect(job.name).toBe(CHECK_SHOWCASE_HEALTH_JOB);
    expect(job.name).toBe('search.check-showcase-health');
    expect(job.every.total({ unit: 'minutes' })).toBe(15);
    expect(job.runAtStart).toBe(true);
    expect(job.maxRunMs).toBe(MAX_RUN_MS);
    await expect(job.run(context)).resolves.toBeUndefined();
    expect(calls).toEqual([context]);
  });

  it.each(['access.denied', 'search.unavailable'])('throws on the refusal %s', async (reason) => {
    const { job } = check(err({ code: reason }));

    await expect(job.run(context)).rejects.toThrow(reason);
  });
});
