import { ok } from '@mondapac/shared-kernel';
import type { Clock, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../unit-of-work/unit-of-work';

// How a worker issues numbered documents from their tasks (tax 3.1, 3.2 and 3.5): invoices, and the notes of refunds.

const BATCH = 20;
/** One run takes this many batches at most; the next run goes on a minute later. */
const MAX_BATCHES = 10;
/** The refusals after which a task is reported as stuck (once, at this count). */
export const DOCUMENT_STUCK_ATTEMPTS = 5;
/** The wait after a refusal doubles from one minute, up to this many minutes. */
const MAX_WAIT_MINUTES = 360;

export type IssueOutcome<Refusal extends string> = 'issued' | 'already-closed' | Refusal;

export interface DocumentTasks<Task extends { readonly attempts: number }, Refusal extends string> {
  findDue(now: Temporal.Instant, limit: number): Promise<readonly Task[]>;
  /** `findDue` is a named statement: those run in a transaction only (ADR-0025). */
  readonly findsInTransaction?: true;
  issueOne(task: Task): Promise<IssueOutcome<Refusal>>;
  /** Answers the refusals so far. */
  countRefusal(task: Task, nextAttemptAt: Temporal.Instant): Promise<number>;
  /** The code of a fault. */
  readonly unavailable: Refusal;
}

export interface DocumentRun<Task, Refusal> {
  readonly issued: number;
  /** `fault`: the class of a fault, never its text: that may quote a name. */
  readonly failed: readonly {
    readonly task: Task;
    readonly code: Refusal;
    readonly fault?: string;
  }[];
  /** The tasks whose refusals just reached the threshold. */
  readonly stuck: readonly {
    readonly task: Task;
    readonly attempts: number;
    readonly code: Refusal;
  }[];
}

/** Issues what is due. A task that is refused, or fails, never holds up the others. */
export async function issueDueDocuments<
  Task extends { readonly attempts: number },
  Refusal extends string,
>(
  deps: { readonly unitOfWork: UnitOfWork; readonly clock: Clock },
  market: MarketContext,
  tasks: DocumentTasks<Task, Refusal>,
): Promise<Result<DocumentRun<Task, Refusal>, never>> {
  let issued = 0;
  const failed: { task: Task; code: Refusal; fault?: string }[] = [];
  const stuck: { task: Task; attempts: number; code: Refusal }[] = [];
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    // A refused task is due again a minute later at the earliest, so no batch repeats one.
    const due = await deps.unitOfWork.run<readonly Task[], never>(
      market,
      async () => ok(await tasks.findDue(deps.clock.now(), BATCH)),
      tasks.findsInTransaction ? {} : { readOnly: true },
    );
    if (!due.ok) return due;
    for (const task of due.value) {
      let outcome: IssueOutcome<Refusal>;
      let fault: { readonly fault: string } | undefined;
      try {
        outcome = await tasks.issueOne(task);
      } catch (error) {
        outcome = tasks.unavailable;
        fault = { fault: error instanceof Error ? error.name : 'unknown' };
      }
      if (outcome === 'issued') issued += 1;
      if (outcome === 'issued' || outcome === 'already-closed') continue;
      const code = outcome;
      failed.push({ task, code, ...fault });
      // Later after each refusal.
      const minutes = Math.min(2 ** Math.min(task.attempts, 9), MAX_WAIT_MINUTES);
      const next = deps.clock.now().add({ minutes });
      const counted = await deps.unitOfWork.run<number, never>(market, async () =>
        ok(await tasks.countRefusal(task, next)),
      );
      const attempts = counted.ok ? counted.value : 0;
      if (attempts === DOCUMENT_STUCK_ATTEMPTS) stuck.push({ task, attempts, code });
    }
    if (due.value.length < BATCH) break;
  }
  return ok({ issued, failed, stuck });
}
