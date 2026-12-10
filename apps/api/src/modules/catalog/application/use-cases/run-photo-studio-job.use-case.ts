import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CutoutEngine } from '../../../../platform/images/cutout-engine';
import { assessQuality } from '../../../../platform/images/quality-checks';
import { runStudio, type StudioStep } from '../../../../platform/images/studio-pipeline';
import {
  ObjectAlreadyExistsError,
  type ObjectStore,
} from '../../../../platform/storage/object-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  STUDIO_MAX_ATTEMPTS,
  type ClaimedStudioJob,
  type PhotoStudioJobStore,
  type PhotoStudioRunLimits,
  type StudioFailureCode,
  type StudioRenditionRecord,
} from '../ports/photo-studio-job.store';

/** How long a worker holds a job before another may take it, and how often it renews. */
export const STUDIO_LEASE_MS = 120_000;
export const STUDIO_HEARTBEAT_MS = 30_000;

export interface RunPhotoStudioJobOutput {
  /** True when a job was processed (done, retried or failed) and the queue may hold more. */
  readonly more: boolean;
}

export type RunPhotoStudioJobFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface RunPhotoStudioJobDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly studioJobs: PhotoStudioJobStore;
  readonly objectStore: ObjectStore;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly studioRunLimits: PhotoStudioRunLimits;
  /** The cutout engine (phase 2); absent or null = no cutout, the photo keeps its background. */
  readonly cutoutEngine?: CutoutEngine | null;
}

/** The file name of a size and format inside a studio set: `thumb`, `thumb-webp`, `card-avif`. */
export function studioFileName(size: string, format: 'jpeg' | 'webp' | 'avif'): string {
  return format === 'jpeg' ? size : `${size}-${format}`;
}

/** The key of one studio file: `<product>/<image>/studio-<job>/<file>`. */
export function studioObjectKey(job: ClaimedStudioJob, file: string): string {
  return `${job.productId}/${job.imageId}/studio-${job.id}/${file}`;
}

class StudioTimeout extends Error {
  override readonly name = 'StudioTimeout';
}

/**
 * `catalog.run-photo-studio-job` (photo studio phase 1b): the work of the photo worker, one job
 * per call. It gives up jobs whose last allowed try ended, claims the next job (a short unit),
 * reads the private master, builds the studio version with no unit open (retouch, white frame,
 * four sizes in three formats), writes the files under a key of the job, then records them and
 * marks the job done in one unit. A photo taken down meanwhile is never given a studio version.
 * A failed try puts the job back in the queue until {@link STUDIO_MAX_ATTEMPTS}; a master that
 * cannot be read as a picture fails at once. While the job runs, a heartbeat renews its lease;
 * the run is bounded by the job timeout (the work itself cannot be cancelled, its result is
 * dropped). Rule `system`, per hosted Market from the photo worker; safe to run in several
 * processes at once.
 */
export class RunPhotoStudioJob extends UseCase<
  Record<string, never>,
  RunPhotoStudioJobOutput,
  RunPhotoStudioJobFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.run-photo-studio-job',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('RunPhotoStudioJob');
  readonly #workerId: string;

  constructor(
    gate: UseCaseGate,
    private readonly deps: RunPhotoStudioJobDependencies,
  ) {
    super(gate);
    this.#workerId = `photo-worker-${String(deps.ids.next<'worker'>())}`;
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<RunPhotoStudioJobOutput, RunPhotoStudioJobFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { deps } = this;
    let job: ClaimedStudioJob | null;
    try {
      const claimed = await deps.unitOfWork.run(market, async () => {
        const now = deps.clock.now();
        await deps.studioJobs.failExhausted(market, now);
        return ok(
          await deps.studioJobs.claim(
            market,
            this.#workerId,
            now,
            now.add({ milliseconds: STUDIO_LEASE_MS }),
          ),
        );
      });
      if (!claimed.ok) return err({ code: 'access.unavailable' });
      job = claimed.value;
    } catch {
      return err({ code: 'access.unavailable' });
    }
    if (job === null) return ok({ more: false });
    const claimed: ClaimedStudioJob = job;

    const started = performance.now();
    const log = (outcome: string, extra: Record<string, unknown> = {}): void =>
      this.#logger.log({
        msg: 'catalog.run-photo-studio-job',
        outcome,
        jobId: job?.id,
        imageId: job?.imageId,
        attempts: job?.attempts,
        ms: Math.round(performance.now() - started),
        marketId: market.marketId,
        correlationId: context.correlationId,
        ...extra,
      });

    const beat = setInterval(() => {
      void this.#heartbeat(context, claimed);
    }, STUDIO_HEARTBEAT_MS);
    try {
      const outcome = await this.#process(context, job);
      log(outcome);
    } catch (error) {
      log('error', { err: error instanceof Error ? error.name : 'unknown' });
      await this.#release(
        context,
        job,
        error instanceof StudioTimeout ? 'timeout' : 'storage-unavailable',
        [],
      );
    } finally {
      clearInterval(beat);
    }
    return ok({ more: true });
  }

  async #heartbeat(context: CallContext, job: ClaimedStudioJob): Promise<void> {
    const { deps } = this;
    try {
      await deps.unitOfWork.run(context.market, async () => {
        const now = deps.clock.now();
        return ok(
          await deps.studioJobs.heartbeat(
            context.market,
            job.id,
            this.#workerId,
            now,
            now.add({ milliseconds: STUDIO_LEASE_MS }),
          ),
        );
      });
    } catch {
      // A missed beat only shortens the lease; the next one renews it.
    }
  }

  /** Puts the job back (until the last try) or fails it. Never throws. */
  async #release(
    context: CallContext,
    job: ClaimedStudioJob,
    code: StudioFailureCode,
    steps: readonly StudioStep[],
  ): Promise<void> {
    const { deps } = this;
    const retry =
      code !== 'unreadable' && code !== 'master-missing' && job.attempts < STUDIO_MAX_ATTEMPTS;
    try {
      await deps.unitOfWork.run(context.market, async () =>
        ok(
          await deps.studioJobs.release(
            context.market,
            job.id,
            this.#workerId,
            deps.clock.now(),
            retry ? { retry: true, steps } : { retry: false, code, steps },
          ),
        ),
      );
    } catch {
      // The lease runs out and the job is taken again or given up.
    }
  }

  async #process(context: CallContext, job: ClaimedStudioJob): Promise<string> {
    const { deps } = this;
    const master = await deps.objectStore
      .get(job.masterObjectKey)
      .catch(() => 'unavailable' as const);
    if (master === 'unavailable') {
      await this.#release(context, job, 'storage-unavailable', []);
      return 'retry:storage-unavailable';
    }
    if (master === null) {
      await this.#release(context, job, 'master-missing', []);
      return 'failed:master-missing';
    }

    let timer: NodeJS.Timeout | undefined;
    // On timeout the engine is told to stop (it frees its memory) before the next job starts.
    const abort = new AbortController();
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        abort.abort();
        reject(new StudioTimeout());
      }, deps.studioRunLimits.jobTimeoutMs);
    });
    let built: Awaited<ReturnType<typeof runStudio>>;
    try {
      built = await Promise.race([
        runStudio(
          master,
          {
            backgroundHex: job.settings.backgroundHex,
            fillPercent: job.settings.fillPercent,
            retouchStrength: job.settings.retouchStrength,
          },
          deps.cutoutEngine ?? null,
          abort.signal,
        ),
        limit,
      ]);
    } finally {
      clearTimeout(timer);
    }
    if (!built.ok) {
      await this.#release(context, job, 'unreadable', []);
      return 'failed:unreadable';
    }
    const { renditions } = built.value;
    // Quality control never fails the job: an unreadable answer only records a skipped step.
    const started = performance.now();
    const assessed = await assessQuality(master);
    const steps: StudioStep[] = [
      ...built.value.steps,
      {
        step: 'quality',
        outcome: assessed.ok
          ? `ok:${assessed.value.flags.join(',') || 'clear'}`
          : 'skipped:unreadable',
        ms: Math.round(performance.now() - started),
      },
    ];
    const quality = assessed.ok
      ? {
          flags: assessed.value.flags,
          metrics: { ...assessed.value.metrics },
          dhash: assessed.value.dhash,
        }
      : undefined;

    const written: string[] = [];
    const records: StudioRenditionRecord[] = [];
    try {
      for (const rendition of renditions) {
        const key = studioObjectKey(job, studioFileName(rendition.size, rendition.format));
        try {
          await deps.objectStore.put(key, rendition.bytes);
        } catch (error) {
          if (!(error instanceof ObjectAlreadyExistsError)) throw error;
          // An earlier try of this very job wrote it: replace it with this try's bytes.
          await deps.objectStore.delete(key);
          await deps.objectStore.put(key, rendition.bytes);
        }
        written.push(key);
        records.push({
          size: rendition.size,
          format: rendition.format,
          objectKey: key,
          sha256: createHash('sha256').update(rendition.bytes).digest(),
          byteSize: rendition.bytes.byteLength,
          width: rendition.width,
          height: rendition.height,
        });
      }
    } catch {
      await this.#remove(written);
      await this.#release(context, job, 'storage-unavailable', steps);
      return 'retry:storage-unavailable';
    }

    const completion = await deps.unitOfWork.run(context.market, async () =>
      ok(
        await deps.studioJobs.complete(
          context.market,
          job,
          this.#workerId,
          deps.clock.now(),
          steps,
          records,
          quality,
        ),
      ),
    );
    if (!completion.ok) {
      await this.#release(context, job, 'storage-unavailable', steps);
      return 'retry:unit';
    }
    switch (completion.value.kind) {
      case 'done':
        await this.#remove(completion.value.supersededKeys);
        return 'done';
      case 'taken-down':
        await this.#remove(written);
        return 'failed:taken-down';
      case 'lost':
        // Another worker holds the job now and may write the same keys: leave the files.
        return 'lost';
    }
  }

  async #remove(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      try {
        await this.deps.objectStore.delete(key);
      } catch {
        // The orphan sweep removes what is left.
      }
    }
  }
}
