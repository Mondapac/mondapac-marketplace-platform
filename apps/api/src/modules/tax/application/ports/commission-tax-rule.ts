import type { CallContext } from '@mondapac/shared-kernel';
import type { CommissionTaxMethod } from '../../domain/commission-tax';

/** The law and tax rule `commission-tax` in force now. Asked outside a unit. */
export interface CommissionTaxRule {
  /** Throws when the rule cannot be read or the Market has none: a method is never guessed. */
  inForce(context: CallContext): Promise<CommissionTaxMethod>;
}
export const COMMISSION_TAX_RULE = Symbol('COMMISSION_TAX_RULE');
