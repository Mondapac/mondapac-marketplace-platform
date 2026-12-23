import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { pushDeviceEdge, type PushDeviceDependencies } from '../push-device-flow';

/**
 * `notifications.purge-expired-push-devices` (Web Push, panel sound phase 2): for one Market,
 * deletes the devices the panel was not opened on for 30 days. Nothing is sent to them already, so
 * it is safe to run twice and concurrently. Rule `system`: run by the daily job only.
 */
export class PurgeExpiredPushDevices extends UseCase<
  Record<string, never>,
  { readonly devices: number },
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
  ): Promise<Result<{ readonly devices: number }, { readonly code: 'access.denied' }>> {
    const edge = pushDeviceEdge(this.deps.clock);
    return this.deps.unitOfWork.run(context.market, async () =>
      ok({ devices: await this.deps.devices.purge(context.market, edge) }),
    );
  }
}
