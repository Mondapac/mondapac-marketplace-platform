import type { CallContext } from '@mondapac/shared-kernel';

/**
 * The Market's general commission rate in force now, in basis points: the most a referral rate can
 * be. Null when it cannot be read or the Market has none. For an admin only; never inside a unit.
 */
export interface GeneralCommission {
  rateBps(context: CallContext): Promise<number | null>;
}

export const GENERAL_COMMISSION = Symbol('MARKETING_GENERAL_COMMISSION');
