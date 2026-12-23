import type { CallContext } from '@mondapac/shared-kernel';
import type { PlatformOrderAlerts } from '../../domain/order-alerts';

/** The Market's Order alerts (admin Settings). Never an error: the launch settings on a failure. */
export interface PlatformOrderAlertsSource {
  read(context: CallContext): Promise<PlatformOrderAlerts>;
}

export const PLATFORM_ORDER_ALERTS = Symbol('PLATFORM_ORDER_ALERTS');
