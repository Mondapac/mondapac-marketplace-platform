import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { IdGenerator } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import type { MarketRegistry } from '../market-config/market-registry';
import type { MarketContextFactory } from '../market-context/market-context.factory';
import type { JobDefinition, JobRegistry, PhotoJobProgress } from '../scheduler/job-registry';
import { PhotoWorkerRuntime } from './photo-worker-runtime';

const uuid = '01990000-0000-7000-8000-000000000001';

function job(
  name: string,
  unit: 'worker' | 'photo-worker',
  run: JobDefinition['run'],
): JobDefinition {
  return { name, unit, every: Temporal.Duration.from({ seconds: 5 }), run };
}

function runtimeOf(jobs: JobDefinition[], markets: string[] = ['AU']) {
  const registry = {
    names: () => jobs.map((entry) => entry.name),
    get: (name: string) => jobs.find((entry) => entry.name === name),
  } as unknown as JobRegistry;
  const marketRegistry = { hostedMarketIds: () => markets } as unknown as MarketRegistry;
  const contexts = {
    forMarket: (marketId: string) => ({
      ok: true,
      value: testMarketContext(marketId, 'default'),
    }),
  } as unknown as MarketContextFactory;
  const ids = { next: () => uuid } as unknown as IdGenerator;
  return new PhotoWorkerRuntime(registry, marketRegistry, contexts, ids, 1, 5);
}

describe('PhotoWorkerRuntime (photo studio phase 1b)', () => {
  let errorLog: jest.SpyInstance;
  beforeEach(() => {
    errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('runs only the jobs of the photo-worker unit', () => {
    const runtime = runtimeOf([
      job('a.tick', 'worker', () => Promise.resolve()),
      job('b.photo', 'photo-worker', () => Promise.resolve({ more: false })),
    ]);
    expect(runtime.jobs().map((entry) => entry.name)).toEqual(['b.photo']);
  });

  it('refuses to start with no photo-worker job', () => {
    const runtime = runtimeOf([job('a.tick', 'worker', () => Promise.resolve())]);
    expect(() => runtime.start()).toThrow(/no job/);
  });

  it('runs the job for every hosted Market', async () => {
    const seen = new Set<string>();
    const runtime = runtimeOf(
      [
        job('b.photo', 'photo-worker', (context): Promise<PhotoJobProgress> => {
          seen.add(context.market.marketId);
          return Promise.resolve({ more: false });
        }),
      ],
      ['AU', 'ZZ'],
    );
    runtime.start();
    await new Promise((resolve) => setTimeout(resolve, 30));
    await runtime.stop(1000);
    expect(seen).toEqual(new Set(['AU', 'ZZ']));
  });

  it('logs a failed run and goes on', async () => {
    let calls = 0;
    const runtime = runtimeOf([
      job('b.photo', 'photo-worker', () => {
        calls += 1;
        return calls === 1 ? Promise.reject(new Error('boom')) : Promise.resolve({ more: false });
      }),
    ]);
    runtime.start();
    await new Promise((resolve) => setTimeout(resolve, 60));
    await runtime.stop(1000);
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(errorLog).toHaveBeenCalledWith(
      expect.objectContaining({ msg: 'job.failed', job: 'b.photo' }),
    );
  });

  it('stops without a new run after stop()', async () => {
    let calls = 0;
    const runtime = runtimeOf([
      job('b.photo', 'photo-worker', () => {
        calls += 1;
        return Promise.resolve({ more: false });
      }),
    ]);
    runtime.start();
    await new Promise((resolve) => setTimeout(resolve, 30));
    await runtime.stop(1000);
    const after = calls;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls).toBe(after);
  });
});
