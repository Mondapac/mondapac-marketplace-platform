import type { CallContext } from '@mondapac/shared-kernel';

/**
 * The Market's usual commission in basis points, only to fill in "Try an amount" on the rates page.
 * `tax` declares it and `commission-payouts` answers it, bound at start by a module of its own
 * (ADR-0077): an import the other way round would close a circle through ordering. Null when the Market
 * has none or it cannot be read: the field is then empty. Never inside a unit.
 */
export interface UsualCommission {
  rateBps(context: CallContext): Promise<number | null>;
}

/** What `tax` holds: nothing until it is bound. */
export class LateBoundUsualCommission implements UsualCommission {
  #bound: UsualCommission | null = null;

  bind(usual: UsualCommission): void {
    this.#bound = usual;
  }

  rateBps(context: CallContext): Promise<number | null> {
    return this.#bound === null ? Promise.resolve(null) : this.#bound.rateBps(context);
  }
}

export const TAX_USUAL_COMMISSION = Symbol('TAX_USUAL_COMMISSION');
