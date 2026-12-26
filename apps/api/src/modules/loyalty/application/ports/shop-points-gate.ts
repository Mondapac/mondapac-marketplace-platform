import type { CallContext } from '@mondapac/shared-kernel';

/**
 * Whether shops may be charged for extra points in the Market, by the answers of its tax adviser: which
 * document the shop gets and what the charge does to the tax of its own sale (ADR-0076). Null while
 * they are missing: nothing is offered, given or charged. Asked outside any unit; throws when it is not
 * known now.
 */
export interface ShopPointsGate {
  open(context: CallContext): Promise<{ readonly taxRateBps: number } | null>;
}

export const SHOP_POINTS_GATE = Symbol('SHOP_POINTS_GATE');
