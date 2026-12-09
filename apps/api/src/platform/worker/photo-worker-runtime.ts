import { Logger } from '@nestjs/common';
import { parseCorrelationId } from '@mondapac/shared-kernel';
import type { IdGenerator } from '@mondapac/shared-kernel';
import { createCallContext, systemActor } from '@mondapac/shared-kernel/contexts';
import type { MarketRegistry } from '../market-config/market-registry';
import type { MarketContextFactory } from '../market-context/market-context.factory';
import type { JobContext, JobDefinition, JobRegistry } from '../scheduler/job-registry';

/** How long an idle photo worker waits before it looks for work again. */
export const PHOTO_IDLE_PAUSE_MS = 2_000;
/** How long `stop()` waits for the photo in flight. */
export const PHOTO_STOP_GRACE_MS = 30_000;
/** The photo worker's liveness line. */
export const PHOTO_HEARTBEAT_MS = 60_000;

/**
 * What the `photo-worker` role runs (photo studio phase 1b; the worker deployment decision of
 * `phase1-worker-deployment-fa.md`): the jobs of the `photo-worker` unit, over and over, for each
 * hosted Market, with that Market's system actor. No relay, no scheduler, no HTTP. `concurrency`
 * loops run side by side (1 by default, at most 2); a loop that did work runs again at once, one
 * that found none waits {@link PHOTO_IDLE_PAUSE_MS}. A failed run is logged and repeated after the
 * pause. Several processes may run it at once: each job claims its own work.
 *
 * Nothing starts on construction; `start-photo-worker.ts` calls {@link start}, and
 * {@link stop} stops new runs and waits up to {@link PHOTO_STOP_GRACE_MS} for the one in flight
 * (a job it abandons keeps its lease and is taken again when the lease ends).
 */
export class PhotoWorkerRuntime {
  private readonly logger = new Logger('PhotoWorkerRuntime');
  private running = false;
  private loops: Promise<void>[] = [];
  private heartbeat: NodeJS.Timeout | undefined;
  private readonly wakes = new Set<() => void>();

  constructor(
    private readonly registry: JobRegistry,
    private readonly markets: MarketRegistry,
    private readonly contexts: MarketContextFactory,
    private readonly ids: IdGenerator,
    private readonly concurrency: number,
    private readonly idlePauseMs: number = PHOTO_IDLE_PAUSE_MS,
  ) {}

  /** The jobs this runtime runs. */
  jobs(): readonly JobDefinition[] {
    return this.registry
      .names()
      .map((name) => this.registry.get(name)!)
      .filter((job) => job.unit === 'photo-worker');
  }

  start(): void {
    if (this.running) return;
    const jobs = this.jobs();
    if (jobs.length === 0) throw new Error('The photo worker has no job to run');
    this.running = true;
    this.loops = Array.from({ length: this.concurrency }, () => this.loop(jobs));
    this.heartbeat = setInterval(
      () => this.logger.log({ msg: 'photo-worker.heartbeat' }),
      PHOTO_HEARTBEAT_MS,
    );
    this.logger.log({
      msg: 'photo-worker.started',
      jobs: jobs.map((job) => job.name),
      concurrency: this.concurrency,
    });
  }

  async stop(graceMs: number = PHOTO_STOP_GRACE_MS): Promise<void> {
    if (!this.running) return;
    this.running = false;
    clearInterval(this.heartbeat);
    for (const wake of [...this.wakes]) wake();
    let timeout: NodeJS.Timeout | undefined;
    const grace = new Promise<void>((resolve) => {
      timeout = setTimeout(resolve, graceMs);
    });
    await Promise.race([Promise.all(this.loops), grace]);
    clearTimeout(timeout);
    this.logger.log({ msg: 'photo-worker.stopped' });
  }

  /** One pass over every job and hosted Market: true when any run did work. */
  async runOnce(jobs: readonly JobDefinition[] = this.jobs()): Promise<boolean> {
    let didWork = false;
    for (const job of jobs) {
      for (const marketId of this.markets.hostedMarketIds()) {
        if (!this.running) return didWork;
        didWork = (await this.runForMarket(job, marketId)) || didWork;
      }
    }
    return didWork;
  }

  private async runForMarket(job: JobDefinition, marketId: string): Promise<boolean> {
    const market = this.contexts.forMarket(marketId);
    const correlationId = parseCorrelationId(this.ids.next<'job-run'>());
    if (!market.ok || !correlationId.ok) {
      this.logger.error({ msg: 'job.market-skipped', job: job.name, marketId });
      return false;
    }
    try {
      const context: JobContext = createCallContext(
        market.value,
        systemActor(market.value),
        correlationId.value,
      );
      const result = await job.run(context);
      return result !== undefined && result.more;
    } catch (error) {
      this.logger.error({
        msg: 'job.failed',
        job: job.name,
        marketId,
        correlationId: correlationId.value,
        err: error,
      });
      return false;
    }
  }

  private async loop(jobs: readonly JobDefinition[]): Promise<void> {
    while (this.running) {
      let didWork = false;
      try {
        didWork = await this.runOnce(jobs);
      } catch (error) {
        this.logger.error({ msg: 'photo-worker.pass-failed', err: error });
      }
      if (this.running && !didWork) await this.pause();
    }
  }

  private pause(): Promise<void> {
    return new Promise<void>((resolve) => {
      const wakes = this.wakes;
      const timer = setTimeout(done, this.idlePauseMs);
      function done(): void {
        clearTimeout(timer);
        wakes.delete(done);
        resolve();
      }
      wakes.add(done);
    });
  }
}
