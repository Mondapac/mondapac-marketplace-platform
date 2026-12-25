import type { Logger } from '@nestjs/common';
import type { CallContext, Clock, Temporal } from '@mondapac/shared-kernel';

export interface RunResult {
  readonly done: number;
  readonly failed: number;
  /** False when the time was up before the work was. */
  readonly finished: boolean;
}

/** A run starts nothing new after this long, so it ends within the jobs' `maxRunMs`. */
export const RUN_MS = 90_000;

/** Our own faults by their text; of any other only the name, as its text may hold data. */
export function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  return error.message.startsWith('loyalty: ') ? error.message : error.name;
}

/** Counts what a job did, one item at a time: one that throws is logged by its ids and passed over. */
export class RunTally {
  #done = 0;
  #failed = 0;
  #finished = true;
  readonly #started: Temporal.Instant;

  constructor(
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly context: CallContext,
    private readonly budgetMs: number = RUN_MS,
  ) {
    this.#started = clock.now();
  }

  /** Whether to go on; ask only while there is work left, as a no is remembered as unfinished. */
  inTime(): boolean {
    const spent = this.clock.now().epochMilliseconds - this.#started.epochMilliseconds;
    if (spent >= this.budgetMs) this.#finished = false;
    return this.#finished;
  }

  async try(ids: Readonly<Record<string, string>>, work: () => Promise<unknown>): Promise<void> {
    if (!this.inTime()) return;
    try {
      await work();
      this.#done += 1;
    } catch (error) {
      this.#failed += 1;
      this.#log('warn', {
        msg: 'loyalty.item-failed',
        ...ids,
        error: reasonOf(error),
      });
    }
  }

  end(msg: string): RunResult {
    const result = { done: this.#done, failed: this.#failed, finished: this.#finished };
    if (!result.finished) this.#log('warn', { msg: `${msg}-unfinished`, ...result });
    else if (result.done > 0 || result.failed > 0) this.#log('log', { msg, ...result });
    return result;
  }

  #log(level: 'log' | 'warn', fields: Readonly<Record<string, unknown>>) {
    this.logger[level]({
      ...fields,
      marketId: this.context.market.marketId,
      correlationId: this.context.correlationId,
    });
  }
}
