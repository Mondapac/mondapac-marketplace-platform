import type { CallContext } from '@mondapac/shared-kernel';
import type { WasPriceRule } from '../../domain/was-price';

export const WAS_PRICE_RULES = Symbol('WasPriceRules');

/** When an earlier price may be shown, as it applies now: a law and tax rule (ADR-0076). */
export interface WasPriceRules {
  /** Null: the Market has none, or it cannot be read. Then none is shown. Outside a unit. */
  inForce(context: CallContext): Promise<WasPriceRule | null>;
}
