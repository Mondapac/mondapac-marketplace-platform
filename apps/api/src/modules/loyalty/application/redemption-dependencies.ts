import type { IdGenerator } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { FieldIssue } from '../domain/rewards';
import type { LoyaltyDependencies } from './loyalty-dependencies';
import type { ActivityRepository } from './ports/activity.repository';
import type { BuyerChecks } from './ports/buyer-checks';
import type { BuyerPast } from './ports/buyer-past';
import type { BuyerPlans } from './ports/buyer-plans';
import type { LoyaltyPolicy, ProgramPolicy, ShopPointsPolicy } from './ports/loyalty-policy';
import type { ProgramRepository } from './ports/program.repository';
import type { RedemptionRepository } from './ports/redemption.repository';
import type { RewardMakers } from './ports/reward-makers';
import type { ShopPointsGate } from './ports/shop-points-gate';
import type { ShopPointsRepository } from './ports/shop-points.repository';

/** What the buyer's side of turning points into rewards needs (marketing PR 6.3). */
export interface RedeemDependencies extends LoyaltyDependencies {
  readonly activities: Pick<ActivityRepository, 'live' | 'givenIn'>;
  readonly past: BuyerPast;
  readonly redemptions: RedemptionRepository;
  readonly programs: ProgramRepository;
  readonly policy: ProgramPolicy & LoyaltyPolicy & ShopPointsPolicy;
  readonly shopPoints: Pick<ShopPointsRepository, 'termsAt'>;
  readonly shopGate: ShopPointsGate;
  readonly makers: RewardMakers;
  readonly plans: BuyerPlans;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
}

/** What making the reward needs: the system's side. */
export interface MakeRewardDependencies extends LoyaltyDependencies {
  readonly redemptions: RedemptionRepository;
  readonly policy: ProgramPolicy;
  readonly makers: RewardMakers;
  readonly checks: BuyerChecks;
}

/** Every refusal of the buyer's side; the HTTP status of each is in presentation. */
export type RedeemFailure =
  | AccessDenied
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  /** The Market has no points program, or it is off. */
  | { readonly code: 'loyalty.disabled' }
  /** What the answer needs cannot be read now. */
  | { readonly code: 'loyalty.unavailable' }
  | { readonly code: 'loyalty.redemption-not-found' }
  /** An admin stopped it for now. */
  | { readonly code: 'loyalty.redemption-stopped' }
  /** Another version of the program is in force than the buyer saw. */
  | { readonly code: 'loyalty.program-changed' }
  | { readonly code: 'loyalty.reward-not-available' }
  | { readonly code: 'loyalty.limit-reached'; readonly limit: 'MONTH' | 'YEAR' }
  | { readonly code: 'loyalty.not-enough-points' }
  | { readonly code: 'loyalty.too-many-redemptions' }
  /** The request key was used for another reward. */
  | { readonly code: 'idempotency.key-reused' };
