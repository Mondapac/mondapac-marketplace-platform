import { createHash } from 'node:crypto';
import { availableParallelism, loadavg } from 'node:os';
import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result, Temporal } from '@mondapac/shared-kernel';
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
import type { MarketDayCalendar } from '../ports/description-writer';
import { CUTOUT_CAP_WINDOW_MS, monthOfDay } from '../ports/photo-studio.repository';
import type {
  PhotoStudioEntitlements,
  SellerCutoutGrant,
} from '../ports/photo-studio-entitlements';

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
  /**
   * The seller's background removal from its membership (phase 2d). Absent = no cutout for a
   * seller's photo (fail closed); platform products do not ask it.
   */
  readonly photoStudioEntitlements?: PhotoStudioEntitlements;
  /** The Market's calendar: the seller's quota is per calendar month of the Market (ADR-0005). */
  readonly calendar?: MarketDayCalendar;
}

export { CUTOUT_CAP_WINDOW_MS };

/**
 * Why a photo gets no cutout (the step log's `skipped:<reason>`). The Market's reasons first
 * (phase 2c-1), then the seller's membership (phase 2d): `plan-off` and `plan-manual` (until the
 * seller asks for it), `monthly-limit` (the month's photos are used), `plan-unavailable` (the
 * membership could not be read).
 */
export type NoCutoutReason =
  | 'engine-off'
  | 'switch-off'
  | 'daily-cap'
  | 'queue-long'
  | 'load-high'
  | 'gate-unavailable'
  | 'plan-off'
  | 'plan-manual'
  | 'monthly-limit'
  | 'plan-unavailable'
  /** Re-process all never spends a seller's quota: only photos counted before are cut out (3b). */
  | 'reprocess-uncounted';

/**
 * The refusals a Re-process all job may not act on (phase 3b): the Market's reasons that pass with
 * time, a membership answer that could not be read (`plan-unavailable`, Mohammad), and the
 * no-quota rule (`reprocess-uncounted`). Refused for one of them, a job of a photo whose ready set
 * has its background removed keeps that set (`cutout-deferred`) rather than bringing it back.
 */
const DEFERRABLE: ReadonlySet<NoCutoutReason> = new Set([
  'daily-cap',
  'queue-long',
  'load-high',
  'gate-unavailable',
  'plan-unavailable',
  'reprocess-uncounted',
]);

const osLoadPerCpu = (): number => (loadavg()[0] ?? 0) / Math.max(1, availableParallelism());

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
      code !== 'unreadable' &&
      code !== 'master-missing' &&
      code !== 'cutout-deferred' &&
      job.attempts < STUDIO_MAX_ATTEMPTS;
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

    const cutout = await this.#cutoutFor(context, job);
    if (
      job.reprocess &&
      cutout.engine === null &&
      DEFERRABLE.has(cutout.reason) &&
      (await this.#readySetHasCutout(context, job))
    ) {
      await this.#release(context, job, 'cutout-deferred', [
        { step: 'cutout', outcome: `deferred:${cutout.reason}`, ms: 0 },
      ]);
      return 'failed:cutout-deferred';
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
            mark: job.mark,
          },
          cutout.engine,
          abort.signal,
          cutout.engine === null ? cutout.reason : undefined,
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
      // A legacy photo is made from its `large` JPEG, not a master: the log says so (phase 3b).
      ...(job.legacy ? [{ step: 'source', outcome: 'legacy-large', ms: 0 }] : []),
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

  /**
   * Whether this photo gets the cutout (phase 2c-1), read just before it is processed so a switch
   * off takes effect at the next photo, whatever settings the job was queued with. The engine runs
   * only when this worker has one, the Market's current mode names it, fewer than the daily cap
   * were started in the last 24 hours, the queue is not long and this machine is not busy; then
   * the run is recorded in the same unit before it starts (a run that times out still counts).
   * For a seller's product, its membership decides next (phase 2d; the order of design section
   * 15: Market switch, then the seller's override, then its plan): only `automatic` cuts a photo
   * out by itself, `manual` only a photo the seller asked for (Remove background), and only while the seller's photos counted this Market month are fewer than
   * its `cutoutsPerMonth`. The photo is counted in the same unit, once: a photo counted before
   * (a retry, Re-process all) runs without counting again. Platform products have no quota.
   * Otherwise the photo is processed without the cutout and the step log says why. Any failure
   * to read is no cutout (fail closed). Several workers may pass a cap by the few runs they
   * start at the same moment; the plan runs one.
   */
  async #cutoutFor(
    context: CallContext,
    job: ClaimedStudioJob,
  ): Promise<
    | { readonly engine: CutoutEngine; readonly reason?: undefined }
    | { readonly engine: null; readonly reason: NoCutoutReason }
  > {
    const { deps } = this;
    const engine = deps.cutoutEngine ?? null;
    if (engine === null) return { engine: null, reason: 'engine-off' };
    const limits = deps.studioRunLimits;
    // Asked outside the unit: memberships reads in a unit of its own.
    const grant: SellerCutoutGrant | 'platform' | null =
      job.sellerId === null
        ? 'platform'
        : ((await deps.photoStudioEntitlements?.ofSeller(context, job.sellerId)) ?? null);
    try {
      const decided = await deps.unitOfWork.run<NoCutoutReason | 'run', never>(
        context.market,
        async () => {
          const now = deps.clock.now();
          const gate = await deps.studioJobs.cutoutGate(
            context.market,
            now.subtract({ milliseconds: CUTOUT_CAP_WINDOW_MS }),
          );
          if (gate.mode !== engine.name) return ok('switch-off' as const);
          if (gate.runsSince >= gate.dailyCap) return ok('daily-cap' as const);
          if (gate.queued > limits.cutoutMaxQueue) return ok('queue-long' as const);
          if ((limits.hostLoadPerCpu ?? osLoadPerCpu)() > limits.cutoutMaxLoadPerCpu) {
            return ok('load-high' as const);
          }
          if (grant !== 'platform') {
            const refused = await this.#countForSeller(context, job, grant, now);
            if (refused !== null) return ok(refused);
          }
          await deps.studioJobs.recordCutoutRun(context.market, {
            jobId: job.id,
            attempt: job.attempts,
            engine: `${engine.name}-${engine.version}`,
            startedAt: now,
          });
          return ok('run' as const);
        },
      );
      if (!decided.ok) return { engine: null, reason: 'gate-unavailable' };
      return decided.value === 'run' ? { engine } : { engine: null, reason: decided.value };
    } catch {
      return { engine: null, reason: 'gate-unavailable' };
    }
  }

  /**
   * The seller's side of the gate, in the caller's unit: null when the photo may be cut out (and
   * is now counted, unless it was already), else why not.
   */
  async #countForSeller(
    context: CallContext,
    job: ClaimedStudioJob,
    grant: SellerCutoutGrant | null,
    now: Temporal.Instant,
  ): Promise<NoCutoutReason | null> {
    const { deps } = this;
    if (grant === null || job.sellerId === null || deps.calendar === undefined) {
      return 'plan-unavailable';
    }
    if (grant.cutoutMode === 'off') return 'plan-off';
    const month = monthOfDay(deps.calendar.dayOf(context.market, now));
    const use = await deps.studioJobs.sellerCutoutUse(
      context.market,
      job.sellerId,
      job.imageId,
      month,
    );
    // A photo counted before runs again without counting (3.19h), under a manual plan too: so a
    // later job of the photo (Re-process all, a new settings version) keeps the background the
    // seller had removed instead of bringing it back (phase 3b, the gap of 3.19i).
    if (use.counted) return null;
    // Re-process all never spends the seller's quota (phase 3b): a photo not counted before keeps
    // its background, or its removed one (deferrable), under any plan; checked before the manual
    // rule so a manual plan cannot bring back a background removed before quotas (Mohammad).
    if (job.reprocess) return 'reprocess-uncounted';
    // Manual: only a photo the seller asked for (the seller panel's Remove background).
    if (grant.cutoutMode === 'manual' && !job.cutoutRequested) return 'plan-manual';
    if (use.used >= grant.cutoutsPerMonth) return 'monthly-limit';
    await deps.studioJobs.recordSellerCutout(context.market, {
      imageId: job.imageId,
      sellerId: job.sellerId,
      month,
      countedAt: now,
    });
    return null;
  }

  /** Whether the photo's ready set has its background removed; unreadable is yes (keep the set). */
  async #readySetHasCutout(context: CallContext, job: ClaimedStudioJob): Promise<boolean> {
    const { deps } = this;
    try {
      const read = await deps.unitOfWork.run(
        context.market,
        async () => ok(await deps.studioJobs.readySetHasCutout(context.market, job.imageId)),
        { readOnly: true },
      );
      return !read.ok || read.value;
    } catch {
      return true;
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
