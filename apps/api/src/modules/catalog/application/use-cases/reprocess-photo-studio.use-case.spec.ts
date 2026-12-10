import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { STUDIO_REPROCESS_PAGE } from '../photo-cutout/studio-reprocess';
import {
  DEFAULT_STUDIO_SETTINGS,
  STUDIO_ENGINE_VERSION,
  type PhotoStudioRepository,
  type StudioJobRequest,
  type StudioSettings,
  type StudioWorkVersion,
} from '../ports/photo-studio.repository';
import { ReprocessPhotoStudio } from './reprocess-photo-studio.use-case';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);
const uuid = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const T0 = Temporal.Instant.from('2026-12-10T00:00:00Z');

describe.each(['AU', 'ZZ'] as const)('Re-process all (photo studio 3b) in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  let settings: StudioSettings | null;
  let photos: { imageId: string; productId: string; legacy: boolean }[];
  let jobs: StudioJobRequest[];
  let failWrites: boolean;
  let sequence: number;

  const hasJob = (imageId: string, work: StudioWorkVersion) =>
    jobs.some(
      (job) =>
        job.imageId === imageId &&
        job.settingsVersion === work.settingsVersion &&
        job.engineVersion === work.engineVersion,
    );
  const unitOfWork = {
    run: async <T, E>(
      _m: MarketContext,
      work: () => Promise<Result<T, E>>,
      options?: { readOnly?: boolean },
    ) => {
      if (failWrites && options?.readOnly !== true) throw new Error('db down');
      return work();
    },
  } as unknown as UnitOfWork;
  const photoStudio = {
    currentSettings: () => Promise.resolve(settings),
    reprocessCandidates: (
      _m: MarketContext,
      work: StudioWorkVersion,
      page: { afterId: string | null; limit: number },
    ) =>
      Promise.resolve(
        photos
          .filter((p) => !hasJob(p.imageId, work))
          .filter((p) => page.afterId === null || p.imageId > page.afterId)
          .slice(0, page.limit)
          .map((p) => ({
            imageId: p.imageId as Id<'ProductImage'>,
            productId: p.productId as Id<'Product'>,
            legacy: p.legacy,
          })),
      ),
    countReprocessCandidates: (_m: MarketContext, work: StudioWorkVersion) => {
      const left = photos.filter((p) => !hasJob(p.imageId, work));
      return Promise.resolve({
        photos: left.length,
        legacy: left.filter((p) => p.legacy).length,
      });
    },
    enqueueMany: (_m: MarketContext, batch: readonly StudioJobRequest[]) => {
      const fresh = batch.filter(
        (job) =>
          !hasJob(job.imageId, {
            settingsVersion: job.settingsVersion,
            engineVersion: job.engineVersion,
          }),
      );
      jobs.push(...fresh);
      return Promise.resolve(fresh.length);
    },
  } as unknown as PhotoStudioRepository;
  const useCase = () =>
    new ReprocessPhotoStudio(gate, {
      unitOfWork,
      photoStudio,
      clock: new FixedClock(T0),
      ids: { next: <K extends string>() => uuid(900_000 + sequence++) as Id<K> },
    });
  const run = (batch: number, context = testCallContext(market, 'system')) =>
    useCase().execute(context, { batch });

  beforeEach(() => {
    settings = { ...DEFAULT_STUDIO_SETTINGS, version: 7, enabled: true };
    photos = Array.from({ length: 450 }, (_, n) => ({
      imageId: uuid(1000 + n),
      productId: uuid(1),
      legacy: n % 3 === 0,
    }));
    jobs = [];
    failWrites = false;
    sequence = 0;
  });

  it('queues every photo with no job at the current version, at the lowest priority', async () => {
    const result = await run(50_000);
    expect(result).toEqual({
      ok: true,
      value: { settingsVersion: 7, queued: 450, legacy: 150, remaining: 0 },
    });
    expect(jobs).toHaveLength(450);
    expect(new Set(jobs.map((job) => job.imageId)).size).toBe(450);
    for (const job of jobs) {
      expect(job).toMatchObject({
        settingsVersion: 7,
        engineVersion: STUDIO_ENGINE_VERSION,
        priority: 2,
        createdAt: T0,
      });
      expect(job.cutoutRequestedBy).toBeUndefined();
    }
  });

  it('stops at the batch cap and goes on from there when run again', async () => {
    const first = await run(STUDIO_REPROCESS_PAGE + 50);
    expect(first).toMatchObject({ ok: true, value: { queued: 250, remaining: 200 } });
    const second = await run(1000);
    expect(second).toMatchObject({ ok: true, value: { queued: 200, remaining: 0 } });
    expect(new Set(jobs.map((job) => job.imageId)).size).toBe(450);
    // Nothing is left: a third run queues nothing.
    expect(await run(1000)).toMatchObject({ ok: true, value: { queued: 0, remaining: 0 } });
  });

  it('a new settings version makes every photo new work again', async () => {
    await run(50_000);
    settings = { ...settings!, version: 8 };
    expect(await run(50_000)).toMatchObject({
      ok: true,
      value: { settingsVersion: 8, queued: 450, remaining: 0 },
    });
  });

  it('refuses while the studio is off or was never set up', async () => {
    settings = { ...settings!, enabled: false };
    expect(await run(10)).toEqual({ ok: false, error: { code: 'studio.off' } });
    settings = null;
    expect(await run(10)).toEqual({ ok: false, error: { code: 'studio.off' } });
    expect(jobs).toEqual([]);
  });

  it('refuses a batch out of bounds', async () => {
    for (const batch of [0, -1, 1.5, 50_001, Number.NaN]) {
      expect(await run(batch)).toEqual({ ok: false, error: { code: 'validation.failed' } });
    }
    expect(jobs).toEqual([]);
  });

  it('is the system’s only', async () => {
    const admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: uuid(5) as Id<'Account'>,
        sessionId: uuid(6) as Id<'Session'>,
        sellerId: null,
      }),
    );
    expect(await run(10, admin)).toEqual({ ok: false, error: { code: 'access.denied' } });
  });

  it('answers unavailable when the queue cannot be written', async () => {
    failWrites = true;
    expect(await run(10)).toEqual({ ok: false, error: { code: 'access.unavailable' } });
  });
});
