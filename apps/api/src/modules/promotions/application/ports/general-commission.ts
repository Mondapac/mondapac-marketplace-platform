import type { CallContext } from '@mondapac/shared-kernel';

/**
 * The Market's general commission rate in force now, in basis points, for an admin's own checks (an
 * estimate: a seller may carry its own rate). Null when it cannot be read or the Market has none; a
 * check then shows no figure rather than a guessed one. Called before any unit opens.
 */
export interface GeneralCommission {
  rateBps(context: CallContext): Promise<number | null>;
}

export const GENERAL_COMMISSION = Symbol('PROMOTIONS_GENERAL_COMMISSION');
