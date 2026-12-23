import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { isActingAs } from '../in-app-notice-flow';
import type { PushDeviceDependencies } from '../push-device-flow';

export type TurnOffPushDeviceFailure =
  { readonly code: 'access.denied' } | { readonly code: 'notifications.push-device-not-found' };

/**
 * Turns phone notifications off for one of the member's own devices (Web Push, panel sound phase
 * 2), this one or a lost phone. Rule `own-resources`, allowed while the seller is not approved and
 * without the order permission: stopping is never refused. A colleague's device, one that is
 * already off and an id that is no id answer the same.
 */
export class TurnOffPushDevice extends UseCase<
  { readonly deviceId: string },
  { readonly code: 'turned-off' },
  TurnOffPushDeviceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.turn-off-push-device',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'allow',
  };

  readonly #logger = new Logger('TurnOffPushDevice');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PushDeviceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly deviceId: string },
  ): Promise<Result<{ readonly code: 'turned-off' }, TurnOffPushDeviceFailure>> {
    const { market, actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'seller' || isActingAs(context)) {
      return err({ code: 'access.denied' });
    }
    const id = parseId<'PushDevice'>(input.deviceId);
    if (!id.ok) return err({ code: 'notifications.push-device-not-found' });
    const { accountId } = actor;
    const removed = await this.deps.unitOfWork.run<undefined, TurnOffPushDeviceFailure>(
      market,
      async () =>
        (await this.deps.devices.removeOwn(market, accountId, id.value))
          ? ok(undefined)
          : err({ code: 'notifications.push-device-not-found' }),
    );
    if (!removed.ok) return removed;
    this.#logger.log({
      msg: 'notifications.push-device-turned-off',
      deviceId: id.value,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok({ code: 'turned-off' });
  }
}
