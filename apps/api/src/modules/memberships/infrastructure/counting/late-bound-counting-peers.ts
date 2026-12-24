import type {
  BuyerAccounts,
  CountingPeers,
  DeliveredPurchases,
} from '../../application/ports/delivered-purchases';

/**
 * The peers of order counting, answering `unavailable` (nothing is counted on a guess; events are
 * retried) until `MembershipsOrderEventsModule` binds ordering and identity at start.
 */
export class LateBoundCountingPeers implements CountingPeers {
  #bound: CountingPeers | null = null;

  bind(peers: CountingPeers): void {
    this.#bound = peers;
  }

  readonly purchases: DeliveredPurchases = {
    one: async (context, request) =>
      this.#bound === null ? 'unavailable' : this.#bound.purchases.one(context, request),
    page: async (context, request) =>
      this.#bound === null ? 'unavailable' : this.#bound.purchases.page(context, request),
  };

  readonly accounts: BuyerAccounts = {
    existing: async (context, accountIds) =>
      this.#bound === null ? 'unavailable' : this.#bound.accounts.existing(context, accountIds),
  };
}
