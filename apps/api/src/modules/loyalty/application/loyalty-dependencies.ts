import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { ActivityRepository } from './ports/activity.repository';
import type { LoyaltyPolicy, ShopPointsPolicy } from './ports/loyalty-policy';
import type { PointsRepository } from './ports/points.repository';
import type { PurchasePeers } from './ports/purchase-peers';
import type { ShopPointsGate } from './ports/shop-points-gate';
import type { ShopPointsRepository } from './ports/shop-points.repository';

export interface LoyaltyDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly points: PointsRepository;
  readonly clock: Clock;
}

/** What the points of a purchase, and those that come with it, are written with. */
export interface LedgerDependencies extends LoyaltyDependencies {
  readonly activities: ActivityRepository;
  readonly shopPoints: ShopPointsRepository;
  readonly ids: IdGenerator;
}

/** What the points of a purchase need beside the ledger. */
export interface PurchasePointsDependencies extends LedgerDependencies {
  readonly policy: LoyaltyPolicy & ShopPointsPolicy;
  readonly shopGate: ShopPointsGate;
  readonly peers: PurchasePeers;
}
