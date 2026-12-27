import type { CommissionTaxRules } from '../../src/modules/commission-payouts/application/ports/commission-tax';
import type { CommissionTaxTerms } from '../../src/modules/commission-payouts/domain/commission';
import { commissionTax } from '../../src/modules/tax/contracts/commission-tax.contract';

/** The tax on the commission in a test: `terms` are what applies now, and the arithmetic is tax's own. */
export class FakeCommissionTax implements CommissionTaxRules {
  /** The facts cannot be read. */
  down = false;

  constructor(public terms: CommissionTaxTerms | null = null) {}

  termsInForce() {
    return Promise.resolve(this.down ? ('unavailable' as const) : this.terms);
  }

  split(terms: CommissionTaxTerms, taken: bigint) {
    return commissionTax(terms, taken);
  }
}
