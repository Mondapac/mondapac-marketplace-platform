import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { JobContext } from '../../../../platform/scheduler/job-registry';
import type { SettleDuePoints } from '../../application/use-cases/settle-due-points.use-case';
import type { SweepPoints } from '../../application/use-cases/sweep-points.use-case';
import { purchasePointsJobs } from './purchase-points.jobs';

describe.each(['AU', 'ZZ'])('the jobs of the points of a purchase in market %s', (code) => {
  const context = testCallContext(
    testMarketContext(code, 'default'),
    'system',
    'points-job-1',
  ) as unknown as JobContext;
  const jobs = (settle: unknown, sweep: unknown) => {
    const calls: [string, unknown][] = [];
    const fake = (name: string, answer: unknown) => ({
      execute: (given: unknown) => {
        calls.push([name, given]);
        return Promise.resolve(answer);
      },
    });
    const [due, lost] = purchasePointsJobs(
      fake('settle', settle) as unknown as SettleDuePoints,
      fake('sweep', sweep) as unknown as SweepPoints,
    );
    return { due: due!, lost: lost!, calls };
  };
  const all = ok({ done: 2, failed: 0, finished: true });

  it('settle what is due every 15 minutes and look for lost events every six hours', async () => {
    const { due, lost, calls } = jobs(all, all);
    expect([due, lost].map(({ name, every }) => [name, every.total('minutes')])).toEqual([
      ['loyalty.settle-due-points', 15],
      ['loyalty.sweep-points', 360],
    ]);
    await due.run(context);
    await lost.run(context);
    expect(calls).toEqual([
      ['settle', context],
      ['sweep', context],
    ]);
  });

  it('fail when an item failed or the use case refused, and not when only the time was up', async () => {
    const refused = err({ code: 'access.denied' });
    const { due, lost } = jobs(refused, ok({ done: 5, failed: 1, finished: true }));
    await expect(due.run(context)).rejects.toThrow('access.denied');
    await expect(lost.run(context)).rejects.toThrow('loyalty.sweep-points: 1 failed');
    const late = jobs(ok({ done: 5, failed: 0, finished: false }), all);
    await expect(late.due.run(context)).resolves.toBeUndefined();
  });
});
