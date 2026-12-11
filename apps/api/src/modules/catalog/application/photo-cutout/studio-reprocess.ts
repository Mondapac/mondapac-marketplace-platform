import { err, ok } from '@mondapac/shared-kernel';
import type { Clock, IdGenerator, MarketContext, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  STUDIO_ENGINE_VERSION,
  STUDIO_REPROCESS_PRIORITY,
  type PhotoStudioRepository,
  type StudioWorkVersion,
} from '../ports/photo-studio.repository';

/** How many photos one unit of Re-process all queues (one insert statement). */
export const STUDIO_REPROCESS_PAGE = 200;

/** The bounds of how many photos one run of Re-process all may queue (its batch cap). */
export const STUDIO_REPROCESS_BATCH_MIN = 1;
export const STUDIO_REPROCESS_BATCH_MAX = 50_000;

export interface StudioReprocessDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly photoStudio: PhotoStudioRepository;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/** What one run of Re-process all did. */
export interface StudioReprocessRun {
  /** The settings version the jobs were queued at. */
  readonly settingsVersion: number;
  /** Jobs added by this run. */
  readonly queued: number;
  /** Photos of this run with no private master (made from the stored `large` JPEG). */
  readonly legacy: number;
  /** Photos still waiting for a job at this version after the run (0 = all queued). */
  readonly remaining: number;
}

/** The work of the Market's current settings with today's engine. */
export function currentWork(settingsVersion: number): StudioWorkVersion {
  return { settingsVersion, engineVersion: STUDIO_ENGINE_VERSION };
}

/**
 * Re-process all (photo studio phase 3b): queues a studio job at the Market's current settings
 * version for every clean photo that has none yet, at the lowest priority, at most `batch` photos,
 * one unit per page of {@link STUDIO_REPROCESS_PAGE}. A photo queued is off the list, so a run that
 * stops (a crash, the batch cap) is resumed by running again; the upload's unique key makes a photo
 * queued twice a no-op. The caller has checked that the studio is on at `settingsVersion`. Legacy
 * photos (no private master) are queued too: the worker builds them from the stored `large` JPEG.
 * No file is read here: the work is the photo worker's.
 */
export async function queueStudioReprocess(
  deps: StudioReprocessDependencies,
  market: MarketContext,
  settingsVersion: number,
  batch: number,
): Promise<Result<StudioReprocessRun, 'unavailable'>> {
  try {
    return await queuePages(deps, market, settingsVersion, batch);
  } catch {
    // The database is down: what was queued stays queued; the next run goes on from there.
    return err('unavailable');
  }
}

async function queuePages(
  deps: StudioReprocessDependencies,
  market: MarketContext,
  settingsVersion: number,
  batch: number,
): Promise<Result<StudioReprocessRun, 'unavailable'>> {
  const work = currentWork(settingsVersion);
  let queued = 0;
  let legacy = 0;
  // A page whose inserts all collide (another run queued them meanwhile) still empties the list,
  // so the loop ends; `seen` bounds it by the batch in any case.
  let seen = 0;
  // A keyset cursor within this run only: each page starts after the last photo of the one before,
  // so the photos just queued are never walked again. A new run starts from the bottom.
  let afterId: string | null = null;
  while (seen < batch) {
    const limit = Math.min(STUDIO_REPROCESS_PAGE, batch - seen);
    const cursor = afterId;
    const page = await deps.unitOfWork.run(market, async () => {
      const candidates = await deps.photoStudio.reprocessCandidates(market, work, {
        afterId: cursor,
        limit,
      });
      const createdAt = deps.clock.now();
      const added = await deps.photoStudio.enqueueMany(
        market,
        candidates.map((candidate) => ({
          id: deps.ids.next<'PhotoStudioJob'>(),
          imageId: candidate.imageId,
          productId: candidate.productId,
          settingsVersion: work.settingsVersion,
          engineVersion: work.engineVersion,
          priority: STUDIO_REPROCESS_PRIORITY,
          createdAt,
        })),
      );
      return ok({
        listed: candidates.length,
        added,
        legacy: candidates.filter((candidate) => candidate.legacy).length,
        last: candidates.at(-1)?.imageId ?? null,
      });
    });
    if (!page.ok) return err('unavailable');
    seen += page.value.listed;
    queued += page.value.added;
    legacy += page.value.legacy;
    afterId = page.value.last;
    if (page.value.listed < limit) break;
  }
  const left = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.photoStudio.countReprocessCandidates(market, work)),
    { readOnly: true },
  );
  if (!left.ok) return err('unavailable');
  return ok({ settingsVersion, queued, legacy, remaining: left.value.photos });
}
