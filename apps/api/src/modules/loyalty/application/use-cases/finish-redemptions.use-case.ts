import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { Redemption } from '../../domain/redemption';
import type { LoyaltyFailure } from '../loyalty-failure';
import { isStopped, makeReward } from '../make-reward';
import { openProgram } from '../ports/loyalty-policy';
import type { DueRedemption } from '../ports/redemption.repository';
import type { MakeRewardDependencies } from '../redemption-dependencies';
import { RunTally, type RunResult } from '../run-tally';

/** Redemptions read at a time. */
const PAGE = 50;
/** A buyer who waits longer than this is a fault that people must see. */
const LONGEST_WAIT = { hours: 24 };

/**
 * `loyalty.finish-redemptions`: tries every redemption again whose reward has no clear answer yet, the
 * longest waiting first (marketing PR 6.3). Rule `system`, a job. Each is looked at once a run, so one
 * that cannot be read stops no other. A redemption that waits for more than a day fails the run, unless
 * it waits because everything is stopped.
 */
export class FinishRedemptions extends UseCase<Record<string, never>, RunResult, LoyaltyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.finish-redemptions',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('FinishRedemptions');

  constructor(
    gate: UseCaseGate,
    private readonly deps: MakeRewardDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<RunResult, LoyaltyFailure>> {
    const run = new RunTally(this.deps.clock, this.#logger, context);
    const now = this.deps.clock.now();
    let after: DueRedemption | null = null;
    while (run.inTime()) {
      const from: DueRedemption | null = after;
      const due: Result<readonly DueRedemption[], never> = await this.deps.unitOfWork.run<
        readonly DueRedemption[],
        never
      >(
        context.market,
        async () => ok(await this.deps.redemptions.due(context.market, now, from, PAGE)),
        { readOnly: true },
      );
      if (!due.ok) return due;
      for (const { id: redemptionId } of due.value) {
        await run.try({ redemptionId }, () => this.#finish(context, redemptionId));
      }
      if (due.value.length < PAGE) break;
      after = due.value.at(-1)!;
    }
    return ok(run.end('loyalty.finish-redemptions'));
  }

  async #finish(context: CallContext, id: Redemption['id']): Promise<void> {
    if ((await makeReward(this.deps, context, id)) !== 'waiting') return;
    const { clock, redemptions, unitOfWork } = this.deps;
    const open = (await openProgram(this.deps, context)) !== null;
    const one = await unitOfWork.run<Redemption | null, never>(
      context.market,
      async () =>
        ok(
          (await isStopped(this.deps, context.market, open))
            ? null
            : await redemptions.find(context.market, id),
        ),
      { readOnly: true },
    );
    if (!one.ok || one.value === null) return;
    const alertAt = one.value.createdAt.add(LONGEST_WAIT);
    if (alertAt.epochMilliseconds < clock.now().epochMilliseconds) {
      throw new Error('loyalty: a buyer waits for a reward for more than a day');
    }
  }
}
