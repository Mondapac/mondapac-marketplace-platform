import type { Clock } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CountedOrdersRepository } from '../ports/counted-orders.repository';
import type { CountingPeers } from '../ports/delivered-purchases';

/** What the order counting use cases need. */
export interface CountingDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly counted: CountedOrdersRepository;
  readonly peers: CountingPeers;
  readonly clock: Clock;
}
