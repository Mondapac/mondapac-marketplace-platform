import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PurchasePointsDependencies } from '../loyalty-dependencies';
import type { LoyaltyFailure } from '../loyalty-failure';
import type { DuePart } from '../ports/points.repository';
import type { OpenCharge } from '../ports/shop-points.repository';
import { settleForPart } from '../purchase-points';
import { readPoints } from '../read-points';
import { CHARGES_PAGE, openCharges, postCharge } from '../shop-points';
import { RunTally, type RunResult } from '../run-tally';

/** Parts read at a time. */
const PAGE = 100;

/**
 * `loyalty.settle-due-points`: looks at every waiting part whose time has come, the longest waiting
 * first (marketing PR 6.1). Rule `system`, a job. One that fails is counted and does not stop the
 * others; it stays due, so the next run tries it again. Then the charges of shops that could not be
 * written to their money ledger before.
 */
export class SettleDuePoints extends UseCase<Record<string, never>, RunResult, LoyaltyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.settle-due-points',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SettleDuePoints');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurchasePointsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<RunResult, LoyaltyFailure>> {
    const { market } = context;
    const run = new RunTally(this.deps.clock, this.#logger, context);
    const now = this.deps.clock.now();
    let after: DuePart | null = null;
    while (run.inTime()) {
      const page: readonly DuePart[] = await readPoints(this.deps, market, (points) =>
        points.dueParts(market, now, after, PAGE),
      );
      for (const { sellerOrderId } of page) {
        await run.try({ sellerOrderId }, () => settleForPart(this.deps, context, sellerOrderId));
      }
      after = page.at(-1) ?? null;
      if (page.length < PAGE) break;
    }
    // What a shop owes for points that became final while its money ledger did not answer.
    let last: Id<'LoyaltyShopCharge'> | null = null;
    while (run.inTime()) {
      const page: readonly OpenCharge[] = await openCharges(this.deps, market, null, last);
      for (const open of page) {
        const { id: chargeId, sellerOrderId } = open.charge;
        await run.try({ chargeId, sellerOrderId }, () => postCharge(this.deps, context, open));
        last = chargeId;
      }
      if (page.length < CHARGES_PAGE) break;
    }
    return ok(run.end('loyalty.settle-due-points'));
  }
}
