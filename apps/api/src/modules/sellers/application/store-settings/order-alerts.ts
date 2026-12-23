import type { CallContext, Result } from '@mondapac/shared-kernel';
import { err } from '@mondapac/shared-kernel';
import type { ChangeScope } from '../../../../platform/audit/change-trail';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { OrderAlertsChanged } from '../../domain/audit';
import {
  NO_SHOP_CHOICE,
  orderAlertsInForce,
  type OrderAlertsInForce,
  type PlatformOrderAlerts,
  type ShopOrderAlerts,
} from '../../domain/order-alerts';
import type { DraftAccessDenied, SellersUnavailable } from '../draft/draft-support';
import type { OrderAlertsRepository, StoredOrderAlerts } from '../ports/order-alerts.repository';
import type { PlatformOrderAlertsSource } from '../ports/platform-order-alerts';
import { storeSettingsLogger } from './store-settings';

// What the Order alerts use cases of the shop share (panel sound, phase 1).

export interface OrderAlertsView {
  /** The version a save must name; 0: the shop never saved them. */
  readonly version: number;
  readonly shop: ShopOrderAlerts;
  /** What a choice of null stands for, and the limits. */
  readonly platform: PlatformOrderAlerts;
  /** What a device that chose nothing for itself rings by. */
  readonly inForce: OrderAlertsInForce;
}

export type OrderAlertsFailure = DraftAccessDenied | SellersUnavailable;

export interface OrderAlertsReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly orderAlerts: OrderAlertsRepository;
  readonly platformOrderAlerts: PlatformOrderAlertsSource;
}

/** The audit rows of the shop's section; its values are codes and switches, so they may show. */
export const orderAlertsChanges = (sellerId: string): ChangeScope => ({
  actions: [OrderAlertsChanged.action],
  targetId: sellerId,
  values: { sides: ['tone', 'volume', 'repeat', 'phoneNotifications'] },
});

export function orderAlertsView(
  stored: StoredOrderAlerts | null,
  platform: PlatformOrderAlerts,
): OrderAlertsView {
  const { version, ...shop } = stored ?? { version: 0, ...NO_SHOP_CHOICE };
  return { version, shop, platform, inForce: orderAlertsInForce(platform, shop) };
}

export async function guarded<T, E extends { readonly code: string }>(
  context: CallContext,
  msg: string,
  work: () => Promise<Result<T, E>>,
): Promise<Result<T, E | SellersUnavailable>> {
  try {
    return await work();
  } catch (error) {
    storeSettingsLogger.error({
      msg,
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'sellers.unavailable' });
  }
}
