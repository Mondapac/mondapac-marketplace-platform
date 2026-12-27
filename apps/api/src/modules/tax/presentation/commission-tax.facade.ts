import { err, type CallContext } from '@mondapac/shared-kernel';
import type { ReadCommissionTaxTerms } from '../application/use-cases/read-commission-tax-terms.use-case';
import type { CommissionTaxFacade } from '../contracts/commission-tax.contract';

/** Passes the caller's `CallContext` unchanged to the use case, so the gate runs. */
export class CommissionTaxFacadeImplementation implements CommissionTaxFacade {
  constructor(private readonly terms: ReadCommissionTaxTerms) {}

  async termsInForce(context: CallContext) {
    const answer = await this.terms.execute(context, {});
    // An actor the rule does not admit learns nothing: a fault to its caller, never "no tax".
    return answer.ok ? answer : err({ code: 'tax.unavailable' } as const);
  }
}
