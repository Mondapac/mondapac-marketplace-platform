import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { CommissionTaxTerms } from '../domain/commission-tax';

// The tax on Mondapac's commission (ADR-0073 decision 7), for `commission-payouts` only: a contract of
// its own, so that dependency-cruiser can confine it (`commission-tax-contract-is-for-the-ledger`), and
// `contracts/index.ts` does not export it. The ledger works on the terms frozen on the order, never on
// today's; checkout gets those in `TaxAnswer`.

export {
  COMMISSION_TAX_METHODS,
  commissionTax,
  type CommissionTaxMethod,
  type CommissionTaxTerms,
  type TaxedCommission,
} from '../domain/commission-tax';

export interface CommissionTaxFacade {
  /**
   * What an order placed now would freeze, for a seller's preview of a sale. Null: no tax on the
   * commission now. Opens units of its own: ask it before a unit, never inside one. `tax.unavailable`
   * is a fault, never "no tax": show no figure.
   */
  termsInForce(
    context: CallContext,
  ): Promise<Result<CommissionTaxTerms | null, { readonly code: 'tax.unavailable' }>>;
}

/** Nest token of the {@link CommissionTaxFacade}, provided and exported by `TaxModule`. */
export const COMMISSION_TAX_FACADE = Symbol('COMMISSION_TAX_FACADE');
