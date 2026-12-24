import type { EvaluationDependencies } from '../memberships-dependencies';
import type { CountedOrdersRepository } from '../ports/counted-orders.repository';
import type { CountingPeers } from '../ports/delivered-purchases';

/** What the order counting use cases need: what they write, and the evaluation that follows. */
export interface CountingDependencies extends EvaluationDependencies {
  readonly counted: CountedOrdersRepository;
  readonly peers: CountingPeers;
}
