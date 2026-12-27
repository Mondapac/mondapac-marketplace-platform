import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { confirmedBefore, unconfirmedBefore } from '../../domain/area-waiting';
import type { AreaWaitingOver, AreaWaitingPolicy, AreaWaitingStore } from '../ports/area-waiting';

/** Entries one unit removes, and the most units of each kind in one run; the next run goes on. */
export const PURGE_AREA_WAITING_BATCH = 50;
const BATCHES_MAX = 40;

export interface PurgeAreaWaitingDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly waiting: AreaWaitingStore;
  readonly waitingPolicy: AreaWaitingPolicy;
  readonly clock: Clock;
}

export interface PurgedAreaWaiting {
  readonly unconfirmed: number;
  readonly expired: number;
}

/**
 * `sellers.purge-area-waiting`, system actor, one Market per run: deletes the addresses nobody confirmed
 * within 48 hours, and the confirmed ones whose area did not open within the months of the law rule
 * `area-waiting-list` (ADR-0076). The rule is asked before each batch, so a hold stops a run under way;
 * a rule on hold or not readable deletes no confirmed entry. An unconfirmed address is no record of
 * anything, so a hold does not keep it. Safe to run twice and at once.
 */
export class PurgeAreaWaiting extends UseCase<
  void,
  PurgedAreaWaiting,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.purge-area-waiting',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurgeAreaWaitingDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<PurgedAreaWaiting, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { waitingPolicy, clock } = this.deps;
    const unconfirmed = await this.#purge(context, () =>
      Promise.resolve({ unconfirmedBefore: unconfirmedBefore(clock.now()) }),
    );
    const expired = await this.#purge(context, async () => {
      const months = await waitingPolicy.monthsKept(context);
      return months === null ? null : { confirmedBefore: confirmedBefore(clock.now(), months) };
    });
    return ok({ unconfirmed, expired });
  }

  async #purge(
    { market }: CallContext,
    next: () => Promise<AreaWaitingOver | null>,
  ): Promise<number> {
    const { unitOfWork, waiting } = this.deps;
    let removed = 0;
    for (let batch = 0; batch < BATCHES_MAX; batch += 1) {
      const over = await next();
      if (over === null) break;
      const done = await unitOfWork.run<number, never>(market, async () =>
        ok(await waiting.removeOver(market, over, PURGE_AREA_WAITING_BATCH)),
      );
      const count = done.ok ? done.value : 0;
      removed += count;
      if (count < PURGE_AREA_WAITING_BATCH) break;
    }
    return removed;
  }
}
