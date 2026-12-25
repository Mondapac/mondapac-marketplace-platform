import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { pushCustomerOf, type CustomerPushDependencies } from '../customer-push-flow';

/**
 * Stops the customer's marketing notifications everywhere (marketing plan PR 5.5): withdraws the
 * consent, then deletes every device. It is also the way out when the consent outlived the devices
 * (the 90 days passed, or another customer took over the browser). Safe to repeat, and works while
 * the Market has notifications off.
 */
export class StopOwnCustomerPush extends UseCase<
  Record<string, never>,
  { readonly code: 'stopped' },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.stop-own-customer-push',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('StopOwnCustomerPush');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustomerPushDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<{ readonly code: 'stopped' }, { readonly code: 'access.denied' }>> {
    const { market } = context;
    const customer = pushCustomerOf(context);
    if (customer === null) return err({ code: 'access.denied' });
    // The consent first: should the second step fail, nothing is sent any more all the same.
    const withdrawn = await this.deps.legal.setOwnPushConsent(context, { granted: false });
    if (!withdrawn.ok) return err({ code: 'access.denied' });
    const removed = await this.deps.unitOfWork.run(market, async () =>
      ok(await this.deps.customerDevices.removeAll(market, customer.accountId)),
    );
    if (!removed.ok) return removed;
    this.#logger.log({
      msg: 'notifications.customer-push-stopped',
      removed: removed.value,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok({ code: 'stopped' });
  }
}
