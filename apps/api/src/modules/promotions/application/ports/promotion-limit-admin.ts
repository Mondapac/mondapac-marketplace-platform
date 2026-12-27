import type { LimitDependencies } from '../../../../platform/dated-limits';
import type { PromotionLimit } from '../../domain/promotion-limits';

/** What the admin use cases of the promotion limits need, bound in the module's infrastructure. */
export type PromotionLimitDependencies = LimitDependencies<PromotionLimit>;

export const PROMOTION_LIMIT_ADMIN = Symbol('PROMOTION_LIMIT_ADMIN');
