import type { CreditBooks } from '../application/ports/money-books';

/** Bound at start by `CommissionPayoutsDisputesModule`: until then the check is "not run". */
export class LateBoundCreditBooks implements CreditBooks {
  #bound: CreditBooks | null = null;

  bind(books: CreditBooks): void {
    this.#bound = books;
  }

  compare(...args: Parameters<CreditBooks['compare']>) {
    return this.#bound === null
      ? Promise.resolve('unavailable' as const)
      : this.#bound.compare(...args);
  }
}
