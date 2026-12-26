import type { CallContext } from '@mondapac/shared-kernel';
import type { TaxSecondAdminRule } from '../../../settings';

/** The Market's tax controls (ADR-0073 decisions 6.2 and 10.2). Read before a unit; never throws. */
export interface TaxControls {
  /** The days a new difference with the register gets; 0 when it cannot be read. */
  differenceDays(context: CallContext): Promise<number>;
  secondAdmin(context: CallContext): Promise<TaxSecondAdminRule>;
}
export const TAX_CONTROLS = Symbol('TAX_CONTROLS');
