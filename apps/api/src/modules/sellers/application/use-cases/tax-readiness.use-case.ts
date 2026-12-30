import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_TAX_REGISTRATION_VIEW } from '../../contracts/permissions';
import type { SellersUnavailable } from '../draft/draft-support';
import { buyingGateRulesOf } from '../buying-gate/read-buying-gate';
import type { BuyingGatePolicy, UnregisteredSellersTopic } from '../ports/buying-gate';
import { adminOnly } from '../service-areas/area-editor';
import type { TaxReadiness, TaxRegistrationStore } from '../ports/tax-registration.store';
import { logOutcome, taxUnavailable } from '../tax-registration/tax-change-flow';

/** The counts, with those the rule in force closes, or would close where it is off (decision 3.4). */
export type TaxReadinessView = TaxReadiness & {
  readonly closed: number;
  readonly enforced: boolean;
};

export type TaxReadinessFailure = { readonly code: 'access.denied' } | SellersUnavailable;

/**
 * `sellers.tax-readiness` (tax section PR 1.1): how many approved sellers have no settled tax answer,
 * and how many the buying gate closes or would close (PR 0.6), for the readiness list of the Tax
 * settings page. Counts only, never a seller or a number. Rule: the
 * protected key `sellers.tax-registration.view` and the admin population.
 */
export class TaxReadinessRead extends UseCase<
  Record<string, never>,
  TaxReadinessView,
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
      readonly buyingGatePolicy: BuyingGatePolicy;
      readonly unregisteredTopic: UnregisteredSellersTopic;
      readonly clock: Clock;
    },
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<TaxReadinessView, TaxReadinessFailure>> {
    if (adminOnly(context) === null) return err({ code: 'access.denied' });
    const { market } = context;
    const { unitOfWork, taxRecords, buyingGatePolicy, clock } = this.deps;
    let result: Result<TaxReadinessView, TaxReadinessFailure>;
    try {
      const rule = await buyingGatePolicy.read(context);
      const { unregisteredMaySell } = await buyingGateRulesOf(this.deps, context, rule);
      result = await unitOfWork.run<TaxReadinessView, TaxReadinessFailure>(
        market,
        async () => {
          const counts = await taxRecords.readiness(market, clock.now(), unregisteredMaySell);
          const { warn, close } = counts.closedWhen;
          return ok({
            ...counts,
            closed: rule.differenceCloses ? close : warn,
            enforced: rule.enforced,
          });
        },
        { readOnly: true },
      );
    } catch (error) {
      result = taxUnavailable(context, 'readiness', error);
    }
    logOutcome(context, 'sellers.tax-readiness', result);
    return result;
  }
}
