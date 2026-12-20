import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { DietReportRepository } from '../ports/diet-review';

export interface ForgetDietReporterInput {
  readonly accountId: Id<'Account'>;
}

export interface ForgetDietReporterOutput {
  /** How many of the account's reports lost their account id now (0 when run again). */
  readonly reports: number;
}

export interface ForgetDietReporterDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly dietReports: DietReportRepository;
}

/**
 * `catalog.forget-diet-reporter` (FE-20261220-diet-report-retention-erasure): account erasure
 * removes the account id from every buyer report of a mistake in food facts the account made in
 * the Market. The reason codes stay with their Diet review rows (the product's history), with no
 * buyer. The account's daily cap and the frequent-reporter signal stop counting them. Rule
 * `system`: the customers deletion job calls it through the catalog privacy facade. Safe to run
 * twice. Not exposed over HTTP.
 */
export class ForgetDietReporter extends UseCase<
  ForgetDietReporterInput,
  ForgetDietReporterOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.forget-diet-reporter',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ForgetDietReporterDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ForgetDietReporterInput,
  ): Promise<Result<ForgetDietReporterOutput, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { deps } = this;
    return deps.unitOfWork.run(market, async () =>
      ok({ reports: await deps.dietReports.forgetAccount(market, input.accountId) }),
    );
  }
}
