import { err } from '@mondapac/shared-kernel';
import type {
  CustomerClubPeer,
  CustomerCreditPeer,
  CustomerStandingPeers,
} from '../application/ports/customer-standing-peers';

const UNAVAILABLE = () => Promise.resolve(err({ code: 'customers.unavailable' }));

/**
 * The club and the credit of the Customers list, refusing (fail closed) until
 * `CustomersSectionsModule` binds the real `memberships` and `wallet` facades at start.
 */
export class LateBoundStandingPeers implements CustomerStandingPeers {
  #bound: CustomerStandingPeers | null = null;

  bind(peers: CustomerStandingPeers): void {
    this.#bound = peers;
  }

  readonly club: CustomerClubPeer = {
    adminBuyerPlans: (...args) =>
      this.#bound === null ? UNAVAILABLE() : this.#bound.club.adminBuyerPlans(...args),
    adminBuyersOnPlan: (...args) =>
      this.#bound === null ? UNAVAILABLE() : this.#bound.club.adminBuyersOnPlan(...args),
  };

  readonly credit: CustomerCreditPeer = {
    adminCustomerCredits: (...args) =>
      this.#bound === null ? UNAVAILABLE() : this.#bound.credit.adminCustomerCredits(...args),
    adminCustomersWithCredit: (...args) =>
      this.#bound === null ? UNAVAILABLE() : this.#bound.credit.adminCustomersWithCredit(...args),
  };
}
