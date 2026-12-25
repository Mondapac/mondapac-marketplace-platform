import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PUSH_COUNT_DAYS } from '../../domain/push-delivery-health';
import { customerPushEdge } from '../customer-push-flow';
import { pushDeviceEdge, type PushDeviceDependencies } from '../push-device-flow';

export interface ExpiredPushRows {
  readonly devices: number;
  readonly customerDevices: number;
  readonly counts: number;
}

/**
 * `notifications.purge-expired-push-devices` (Web Push, panel sound phase 2): for one Market,
 * deletes the devices the panel was not opened on for 30 days, the customers' devices the site was
 * not opened on for 90 days (nothing is sent to either already) and the delivery counts older than
 * 30 days. It is safe to run twice and concurrently. Rule `system`: run by the daily job only.
 */
export class PurgeExpiredPushDevices extends UseCase<
  Record<string, never>,
  ExpiredPushRows,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.purge-expired-push-devices',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PushDeviceDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<ExpiredPushRows, { readonly code: 'access.denied' }>> {
    const { market } = context;
    const { clock, customerDevices, delivery, devices, unitOfWork } = this.deps;
    const counted = clock.now().subtract({ hours: PUSH_COUNT_DAYS * 24 });
    return unitOfWork.run(market, async () =>
      ok({
        devices: await devices.purge(market, pushDeviceEdge(clock)),
        customerDevices: await customerDevices.purge(market, customerPushEdge(clock)),
        counts: await delivery.purge(market, counted),
      }),
    );
  }
}
