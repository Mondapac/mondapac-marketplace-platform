import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PurchasePointsDependencies } from '../loyalty-dependencies';
import type { LoyaltyFailure } from '../loyalty-failure';
import type { DuePart } from '../ports/points.repository';
import { settleForPart } from '../purchase-points';
import { readPoints } from '../read-points';
import { RunTally, type RunResult } from '../run-tally';

/** Parts read at a time. */
const PAGE = 100;

/**
 * `loyalty.settle-due-points`: looks at every waiting part whose time has come, the longest waiting
 * first (marketing PR 6.1). Rule `system`, a job. One that fails is counted and does not stop the
 * others; it stays due, so the next run tries it again.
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
    return ok(run.end('loyalty.settle-due-points'));
  }
}
