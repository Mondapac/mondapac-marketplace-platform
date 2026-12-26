import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { readEndsToWrite, writeEnd, type EndPointsDependencies } from '../end-points-flow';
import type { LoyaltyFailure } from '../loyalty-failure';
import { RunTally, type RunResult } from '../run-tally';

/**
 * `loyalty.end-unused-points`: writes when a buyer's unused points end, some 30 days ahead, and ends
 * them when it has come (marketing PR 6.7). Rule `system`, a job. Safe to run twice and concurrently:
 * each account is read again under its lock.
 */
export class EndUnusedPoints extends UseCase<Record<string, never>, RunResult, LoyaltyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.end-unused-points',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('EndUnusedPoints');

  constructor(
    gate: UseCaseGate,
    private readonly deps: EndPointsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<RunResult, LoyaltyFailure>> {
    const run = new RunTally(this.deps.clock, this.#logger, context);
    let after: Id<'Account'> | null = null;
    while (run.inTime()) {
      const page: Awaited<ReturnType<typeof readEndsToWrite>> = await readEndsToWrite(
        this.deps,
        context,
        after,
      );
      if (!page.ok) return page;
      for (const accountId of page.value.accountIds) {
        await run.try({ accountId }, () => writeEnd(this.deps, context, accountId));
      }
      after = page.value.next;
      if (after === null) break;
    }
    return ok(run.end('loyalty.end-unused-points'));
  }
}
