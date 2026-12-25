import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  customerPushEdge,
  pushCustomerOf,
  type CustomerPushDependencies,
} from '../customer-push-flow';

export type TurnOffCustomerPushDeviceFailure =
  { readonly code: 'access.denied' } | { readonly code: 'notifications.push-device-not-found' };

/**
 * Turns marketing notifications off for one of the customer's own devices (marketing plan PR 5.5).
 * With the last device the consent is withdrawn too, so nothing is left agreed to that the customer
 * cannot see; that also happens when the named device is already gone. Works while the Market has
 * notifications off: stopping is never refused.
 */
export class TurnOffCustomerPushDevice extends UseCase<
  { readonly deviceId: string },
  { readonly code: 'turned-off' },
  TurnOffCustomerPushDeviceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.turn-off-customer-push-device',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('TurnOffCustomerPushDevice');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustomerPushDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly deviceId: string },
  ): Promise<Result<{ readonly code: 'turned-off' }, TurnOffCustomerPushDeviceFailure>> {
    const { market } = context;
    const { customerDevices } = this.deps;
    const customer = pushCustomerOf(context);
    if (customer === null) return err({ code: 'access.denied' });
    const id = parseId<'CustomerPushDevice'>(input.deviceId);
    const edge = customerPushEdge(this.deps.clock);
    const done = await this.deps.unitOfWork.run(
      market,
      async () => {
        const removed =
          id.ok && (await customerDevices.remove(market, customer.accountId, id.value));
        const left = await customerDevices.ofAccount(market, customer.accountId, edge);
        return ok({ removed, last: left.length === 0 });
      },
      // Two devices turned off at once: one of the two sees that none is left.
      { isolation: 'serializable' },
    );
    if (!done.ok) return done;
    const { removed, last } = done.value;
    if (last) {
      const withdrawn = await this.deps.legal.setOwnPushConsent(context, { granted: false });
      if (!withdrawn.ok) return err({ code: 'access.denied' });
    }
    this.#logger.log({
      msg: 'notifications.customer-push-device-turned-off',
      removed,
      consentWithdrawn: last,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return removed
      ? ok({ code: 'turned-off' })
      : err({ code: 'notifications.push-device-not-found' });
  }
}
