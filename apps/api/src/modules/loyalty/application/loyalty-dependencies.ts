import type { Clock } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { LoyaltyPolicy } from './ports/loyalty-policy';
import type { PointsRepository } from './ports/points.repository';
import type { PurchasePeers } from './ports/purchase-peers';

export interface LoyaltyDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly points: PointsRepository;
  readonly clock: Clock;
}

/** What the points of a purchase need beside the ledger. */
export interface PurchasePointsDependencies extends LoyaltyDependencies {
  readonly policy: LoyaltyPolicy;
  readonly peers: PurchasePeers;
}
