import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { JobContext } from '../../../../platform/scheduler/job-registry';
import type { SeedAttributes } from '../../application/use-cases/seed-attributes.use-case';
import type { UpgradeCoreGroups } from '../../application/use-cases/upgrade-core-groups.use-case';
import { SEED_ATTRIBUTES_JOB, seedAttributesJob } from './seed-attributes.job';
import { UPGRADE_CORE_GROUPS_JOB, upgradeCoreGroupsJob } from './upgrade-core-groups.job';

const CURRENT = { revised: 0, refused: 0, missing: [], raced: false };

describe.each(['AU', 'ZZ'] as const)('catalog attribute jobs in market %s', (code) => {
  const context = testCallContext(
    testMarketContext(code, 'default'),
    'system',
    'catalog-job-0001',
  ) as unknown as JobContext;
  const jobs = (seedAnswer: unknown, upgradeAnswer: unknown) => {
    const calls: string[] = [];
    const seed = {
      execute: (c: unknown) => {
        expect(c).toBe(context);
        calls.push('seed');
        return Promise.resolve(seedAnswer);
      },
    } as unknown as SeedAttributes;
    const upgrade = {
      execute: (c: unknown) => {
        expect(c).toBe(context);
        calls.push('upgrade');
        return Promise.resolve(upgradeAnswer);
      },
    } as unknown as UpgradeCoreGroups;
    return {
      seedJob: seedAttributesJob(seed, upgrade),
      upgradeJob: upgradeCoreGroupsJob(upgrade),
      calls,
    };
  };

  it('seeds, then brings the feature sets to the current Core in the same run', async () => {
    const { seedJob, calls } = jobs(ok({ created: 1 }), ok({ ...CURRENT, revised: 2 }));

    expect(seedJob.name).toBe(SEED_ATTRIBUTES_JOB);
    expect(seedJob.runAtStart).toBe(true);
    await expect(seedJob.run(context)).resolves.toBeUndefined();
    expect(calls).toEqual(['seed', 'upgrade']);
  });

  it('upgrades nothing when the seed is refused', async () => {
    const { seedJob, calls } = jobs(err({ code: 'seed.claim-text-refused' }), ok(CURRENT));

    await expect(seedJob.run(context)).rejects.toThrow('seed.claim-text-refused');
    expect(calls).toEqual(['seed']);
  });

  it('throws when the Core upgrade after the seed is refused', async () => {
    const { seedJob } = jobs(ok({ created: 0 }), err({ code: 'access.denied' }));

    await expect(seedJob.run(context)).rejects.toThrow('core upgrade refused: access.denied');
  });

  it('keeps the hourly upgrade job as the backstop, run at start', async () => {
    const { upgradeJob, calls } = jobs(ok({ created: 0 }), ok(CURRENT));

    expect(upgradeJob.name).toBe(UPGRADE_CORE_GROUPS_JOB);
    expect(upgradeJob.every.total({ unit: 'hours' })).toBe(1);
    expect(upgradeJob.runAtStart).toBe(true);
    await expect(upgradeJob.run(context)).resolves.toBeUndefined();
    expect(calls).toEqual(['upgrade']);
  });
});
