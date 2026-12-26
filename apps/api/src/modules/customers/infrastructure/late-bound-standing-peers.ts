import { err } from '@mondapac/shared-kernel';
import type {
  CustomerClubPeer,
  CustomerCreditPeer,
  CustomerPointsPeer,
  CustomerStandingPeers,
} from '../application/ports/customer-standing-peers';

const UNAVAILABLE = () => Promise.resolve(err({ code: 'customers.unavailable' }));

/**
 * The club, the credit and the points of the Customers list, refusing (fail closed) until
 * `CustomersSectionsModule` binds the real `memberships`, `wallet` and `loyalty` facades at start.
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

  readonly points: CustomerPointsPeer = {
    adminCustomerPoints: (...args) =>
      this.#bound === null ? UNAVAILABLE() : this.#bound.points.adminCustomerPoints(...args),
    adminCustomersWithPoints: (...args) =>
      this.#bound === null ? UNAVAILABLE() : this.#bound.points.adminCustomersWithPoints(...args),
  };
}
