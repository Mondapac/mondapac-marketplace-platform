import type { CallContext } from '@mondapac/shared-kernel';
import {
  commissionTax,
  type CommissionTaxFacade,
} from '../../tax/contracts/commission-tax.contract';
import type { CommissionTaxRules } from '../application/ports/commission-tax';
import type { CommissionTaxTerms } from '../domain/commission';

/** {@link CommissionTaxRules} on `tax`: no rate, method or rounding of the commission's tax lives here. */
export class FacadeCommissionTax implements CommissionTaxRules {
  constructor(private readonly tax: CommissionTaxFacade) {}

  async termsInForce(context: CallContext): Promise<CommissionTaxTerms | null | 'unavailable'> {
    try {
      const answer = await this.tax.termsInForce(context);
      return answer.ok ? answer.value : 'unavailable';
    } catch {
      return 'unavailable';
    }
  }

  split(terms: CommissionTaxTerms, taken: bigint) {
    return commissionTax(terms, taken);
  }
}
