import type { CallContext } from '@mondapac/shared-kernel';
import type { TaxSecondAdminRule } from '../../../settings';

/** "Second admin required" (ADR-0073 decision 10.2), read before the unit of the change. */
export interface SecondAdminPolicy {
  /** Never throws: what cannot be read is required, with nobody who counts. */
  rule(context: CallContext): Promise<TaxSecondAdminRule>;
}
export const TAX_SECOND_ADMIN_POLICY = Symbol('TAX_SECOND_ADMIN_POLICY');
