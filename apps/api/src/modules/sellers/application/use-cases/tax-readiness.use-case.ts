import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_TAX_REGISTRATION_VIEW } from '../../contracts/permissions';
import type { SellersUnavailable } from '../draft/draft-support';
import { adminOnly } from '../service-areas/area-editor';
import type { TaxReadiness, TaxRegistrationStore } from '../ports/tax-registration.store';
import { logOutcome, taxUnavailable } from '../tax-registration/tax-change-flow';

export type TaxReadinessFailure = { readonly code: 'access.denied' } | SellersUnavailable;

/**
 * `sellers.tax-readiness` (tax section PR 1.1): how many approved sellers have no settled tax answer,
 * for the readiness list of the Tax settings page. Counts only, never a seller or a number. Rule: the
 * protected key `sellers.tax-registration.view` and the admin population.
 */
export class TaxReadinessRead extends UseCase<
  Record<string, never>,
  TaxReadiness,
  TaxReadinessFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.tax-readiness',
    rule: { kind: 'permissions', allOf: [SELLERS_TAX_REGISTRATION_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: {
      readonly unitOfWork: UnitOfWork;
      readonly taxRecords: Pick<TaxRegistrationStore, 'readiness'>;
      readonly clock: Clock;
    },
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<TaxReadiness, TaxReadinessFailure>> {
    if (adminOnly(context) === null) return err({ code: 'access.denied' });
    const { market } = context;
    let result: Result<TaxReadiness, TaxReadinessFailure>;
    try {
      result = await this.deps.unitOfWork.run<TaxReadiness, TaxReadinessFailure>(
        market,
        async () => ok(await this.deps.taxRecords.readiness(market, this.deps.clock.now())),
        { readOnly: true },
      );
    } catch (error) {
      result = taxUnavailable(context, 'readiness', error);
    }
    logOutcome(context, 'sellers.tax-readiness', result);
    return result;
  }
}
