import type { CallContext } from '@mondapac/shared-kernel';
import type { TaxSecondAdminRule } from '../../../settings';

/**
 * The Market's "Second admin required" (ADR-0073 decision 10.2), of `settings`. Read before a unit; it
 * never throws, and a rule that cannot be read counts as on.
 */
export interface TaxSecondAdmin {
  rule(context: CallContext): Promise<TaxSecondAdminRule>;
}
export const TAX_SECOND_ADMIN = Symbol('TAX_SECOND_ADMIN');
