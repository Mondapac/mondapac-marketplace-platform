import type { LimitDependencies } from '../../../../platform/dated-limits';
import type { MinimumOrderLimit } from '../../domain/minimum-order';

/** What the admin use cases of the highest minimum order need, bound in the module's infrastructure. */
export type MinimumOrderLimitDependencies = LimitDependencies<MinimumOrderLimit>;

export const MINIMUM_ORDER_LIMIT_ADMIN = Symbol('MINIMUM_ORDER_LIMIT_ADMIN');
