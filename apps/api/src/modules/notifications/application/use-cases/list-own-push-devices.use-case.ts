import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_SELLER_ORDER_VIEW } from '../../../ordering';
import { PUSH_DEVICES_PER_ACCOUNT } from '../../domain/push-device';
import { isActingAs } from '../in-app-notice-flow';
import { pushDeviceEdge, type PushDeviceDependencies } from '../push-device-flow';
import { viewOfPushDevice, type PushDeviceView } from '../push-device-view';

export interface OwnPushDevices {
  /** What the browser subscribes with; null: phone notifications are off on this platform. */
  readonly publicKey: string | null;
  readonly limit: number;
  /** The member's own devices, newest first. */
  readonly devices: readonly PushDeviceView[];
}

/**
 * The member's own phones with order notifications on, and what the browser needs to add this one
 * (Web Push, panel sound phase 2). The same rule as turning one on; a member sees no colleague's
 * device, and an acting-as session sees none.
 */
export class ListOwnPushDevices extends UseCase<
  Record<string, never>,
  OwnPushDevices,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.list-own-push-devices',
    rule: { kind: 'permissions', allOf: [ORDERING_SELLER_ORDER_VIEW.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PushDeviceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<OwnPushDevices, { readonly code: 'access.denied' }>> {
    const { market, actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'seller' || isActingAs(context)) {
      return err({ code: 'access.denied' });
    }
    const { accountId, sessionId } = actor;
    const edge = pushDeviceEdge(this.deps.clock);
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.devices.ofAccount(market, accountId, edge)),
      { readOnly: true },
    );
    if (!read.ok) return read;
    return ok({
      publicKey: this.deps.transport.publicKey,
      limit: PUSH_DEVICES_PER_ACCOUNT,
      devices: read.value.map((device) => viewOfPushDevice(device, sessionId)),
    });
  }
}
