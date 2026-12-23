import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_ORDER_ALERTS_VIEW } from '../../../settings';
import {
  PUSH_HEALTH_HOURS,
  pushCountsOf,
  type PushDeliveryReason,
} from '../../domain/push-delivery-health';
import { PUSH_SERVICES, type PushService } from '../../domain/push-device';
import type { PushDeviceDependencies } from '../push-device-flow';

export interface PushDeliveryView {
  /** Whether this server has a key to send with; without one no phone can be turned on. */
  readonly ready: boolean;
  /** The hours the counts cover. */
  readonly hours: number;
  /** Every push service, in a fixed order. */
  readonly services: readonly {
    readonly service: PushService;
    readonly sent: number;
    readonly refused: number;
    readonly failed: number;
    /** The open alert of the service, or null. */
    readonly alert: { readonly reason: PushDeliveryReason; readonly since: string } | null;
  }[];
}

/**
 * `notifications.view-push-delivery`: how the phone notifications of the last day went, by push
 * service, for the admin's Order alerts page. Counts of requests only: no seller, member or device.
 */
export class ViewPushDelivery extends UseCase<
  Record<string, never>,
  PushDeliveryView,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.view-push-delivery',
    rule: { kind: 'permissions', allOf: [SETTINGS_ORDER_ALERTS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PushDeviceDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<PushDeliveryView, { readonly code: 'access.denied' }>> {
    const { clock, delivery, transport, unitOfWork } = this.deps;
    const { market } = context;
    const since = clock.now().subtract({ hours: PUSH_HEALTH_HOURS });
    return unitOfWork.run(
      market,
      async () => {
        const slots = await delivery.slots(market, since);
        const alerts = await delivery.openAlerts(market);
        return ok({
          ready: transport.publicKey !== null,
          hours: PUSH_HEALTH_HOURS,
          services: PUSH_SERVICES.map((service) => {
            const { sent, refused, failed } = pushCountsOf(slots, service);
            const open = alerts.find((alert) => alert.service === service);
            return {
              service,
              sent,
              refused,
              failed,
              alert:
                open === undefined
                  ? null
                  : { reason: open.reason, since: open.raisedAt.toString() },
            };
          }),
        });
      },
      { readOnly: true },
    );
  }
}
