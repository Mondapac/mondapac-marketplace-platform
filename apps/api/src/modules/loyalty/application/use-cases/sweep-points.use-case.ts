import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PurchasePointsDependencies } from '../loyalty-dependencies';
import type { LoyaltyFailure } from '../loyalty-failure';
import type { IdPage } from '../ports/purchase-peers';
import { earnForOrder, readPoints, settleForPart } from '../purchase-points';
import { RunTally, type RunResult } from '../run-tally';

/** How far back a run looks: longer than a delivery is retried, and than a stopped worker is missed. */
const LOOK_BACK = { hours: 14 * 24 };
/** What is newer still has its event on the way. */
const LEAVE_TO_EVENTS = { hours: 1 };

/**
 * `loyalty.sweep-points`: makes up for events that never arrived (marketing PR 6.1): paid orders
 * nobody decided on, and final points whose order was refunded or lost in a dispute since. Waiting
 * points need nothing here: `loyalty.settle-due-points` reads them again anyway. Rule `system`, a job.
 */
export class SweepPoints extends UseCase<Record<string, never>, RunResult, LoyaltyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.sweep-points',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SweepPoints');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurchasePointsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<RunResult, LoyaltyFailure>> {
    const { market } = context;
    const { clock, peers } = this.deps;
    const run = new RunTally(clock, this.#logger, context);
    const now = clock.now();
    const window = { from: now.subtract(LOOK_BACK), to: now.subtract(LEAVE_TO_EVENTS) };

    const settle = async (ids: readonly Id<'SellerOrder'>[]) => {
      const final = await readPoints(this.deps, market, (points) => points.finalAmong(market, ids));
      for (const sellerOrderId of final) {
        await run.try({ sellerOrderId }, () => settleForPart(this.deps, context, sellerOrderId));
      }
    };
    // Points to take back come first: they can be used meanwhile.
    await settle(await peers.lostSince(context, window.from));
    await this.pages(run, (after) => peers.refunded(context, window, after), settle);
    await this.pages(
      run,
      (after) => peers.orders(context, window, after),
      async (ids) => {
        const undecided = await readPoints(this.deps, market, (points) =>
          points.undecidedAmong(market, ids),
        );
        for (const orderId of undecided) {
          await run.try({ orderId }, () => earnForOrder(this.deps, context, orderId));
        }
      },
    );
    return ok(run.end('loyalty.sweep-points'));
  }

  private async pages<K extends string>(
    run: RunTally,
    read: (after: string | null) => Promise<IdPage<K>>,
    work: (ids: readonly Id<K>[]) => Promise<void>,
  ): Promise<void> {
    let after: string | null = null;
    do {
      const page: IdPage<K> = await read(after);
      await work(page.ids);
      after = page.next;
    } while (after !== null && run.inTime());
  }
}
