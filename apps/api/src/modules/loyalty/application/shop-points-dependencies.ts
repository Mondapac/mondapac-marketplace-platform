import type { Clock } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { LoyaltyPolicy, ShopPointsPolicy } from './ports/loyalty-policy';
import type { ProgramRepository } from './ports/program.repository';
import type { ShopPointsGate } from './ports/shop-points-gate';
import type { ShopPointsRepository } from './ports/shop-points.repository';
import type { ProgramFailure } from './program-dependencies';

/** What setting the price and a shop's own extra points need (marketing PR 6.8). */
export interface ShopPointsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly shopPoints: ShopPointsRepository;
  readonly programs: Pick<ProgramRepository, 'inForce'>;
  readonly policy: LoyaltyPolicy & ShopPointsPolicy;
  readonly shopGate: ShopPointsGate;
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

export type ShopPointsFailure =
  | ProgramFailure
  /** Shops cannot give extra points in this Market now. */
  | { readonly code: 'loyalty.shop-points-closed' }
  /** The price or the shop's own extra points are not the ones the caller read. */
  | { readonly code: 'loyalty.shop-points-changed' };
