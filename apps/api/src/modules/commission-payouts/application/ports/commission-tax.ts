import type { CallContext } from '@mondapac/shared-kernel';
import type { CommissionTaxTerms } from '../../domain/commission';

/** The tax on Mondapac's commission, as `tax` works it out (ADR-0073 decision 7). */
export interface CommissionTaxRules {
  /**
   * What an order placed now would freeze, for a seller's preview; null: no tax. `unavailable` is a
   * fault: show no figure. Asked outside a unit. The ledger never asks this: it has the order's terms.
   */
  termsInForce(context: CallContext): Promise<CommissionTaxTerms | null | 'unavailable'>;
  /** The commission without its tax, and the tax, for the commission really taken. Pure. */
  split(
    terms: CommissionTaxTerms,
    taken: bigint,
  ): { readonly commission: bigint; readonly tax: bigint };
}
export const COMMISSION_TAX_RULES = Symbol('COMMISSION_TAX_RULES');
