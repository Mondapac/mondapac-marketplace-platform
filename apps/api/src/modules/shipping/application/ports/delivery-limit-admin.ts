import type { LimitDependencies } from '../../../../platform/dated-limits';
import type { DeliveryLimit } from '../../domain/delivery-limits';

/** What the admin use cases of the delivery limits need, bound in the module's infrastructure. */
export type DeliveryLimitDependencies = LimitDependencies<DeliveryLimit>;

export const DELIVERY_LIMIT_ADMIN = Symbol('DELIVERY_LIMIT_ADMIN');
