import type { LimitDependencies } from '../../../../platform/dated-limits';
import type { PointsLimit } from '../../domain/points-limits';

/** What the admin use cases of the points limits need, bound in the module's infrastructure. */
export type PointsLimitDependencies = LimitDependencies<PointsLimit>;

export const POINTS_LIMIT_ADMIN = Symbol('POINTS_LIMIT_ADMIN');
