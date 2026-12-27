import type { MoneyCheckSource } from '../application/ports/money-check-source';

/** Bound at start by `CommissionPayoutsDisputesModule`, like the payout calls to payments. */
export class LateBoundMoneyCheckSource implements MoneyCheckSource {
  #bound: MoneyCheckSource | null = null;

  bind(source: MoneyCheckSource): void {
    this.#bound = source;
  }

  checkDay(...args: Parameters<MoneyCheckSource['checkDay']>) {
    return this.#bound === null
      ? Promise.resolve('unavailable' as const)
      : this.#bound.checkDay(...args);
  }

  lookAgain(...args: Parameters<MoneyCheckSource['lookAgain']>) {
    return this.#bound === null
      ? Promise.resolve('unavailable' as const)
      : this.#bound.lookAgain(...args);
  }

  recordTransfers(...args: Parameters<MoneyCheckSource['recordTransfers']>) {
    return this.#bound === null
      ? Promise.resolve('unavailable' as const)
      : this.#bound.recordTransfers(...args);
  }
}
