import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CustomerPushDevice } from '../../domain/customer-push';
import {
  checkBrowser,
  customerPushEdge,
  viewOfCustomerDevice,
  type CustomerPushBrowser,
  type CustomerPushDependencies,
  type CustomerPushDeviceView,
  type CustomerPushRefusal,
} from '../customer-push-flow';

export type ConfirmCustomerPushDeviceFailure =
  CustomerPushRefusal | { readonly code: 'notifications.push-device-not-found' };

/**
 * The site was opened in a browser that holds a subscription: keeps that device for another while
 * (marketing plan PR 5.5). It only renews a device this customer turned on and still agrees to; it
 * never adds one and never gives consent. Any other answer is `push-device-not-found`, on which the
 * browser drops its subscription. A device of the customer who used this browser before is deleted:
 * their notifications must not reach the person who uses it now.
 */
export class ConfirmCustomerPushDevice extends UseCase<
  CustomerPushBrowser,
  CustomerPushDeviceView,
  ConfirmCustomerPushDeviceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.confirm-customer-push-device',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustomerPushDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CustomerPushBrowser,
  ): Promise<Result<CustomerPushDeviceView, ConfirmCustomerPushDeviceFailure>> {
    const { market } = context;
    const { clock, customerDevices } = this.deps;
    const checked = await checkBrowser(this.deps, context, input);
    if (!checked.ok) return checked;
    const { accountId, sessionId, endpointHash, sealed } = checked.value;
    const consent = await this.deps.legal.ownPushConsent(context);
    if (!consent.ok) return err({ code: 'access.denied' });
    const edge = customerPushEdge(clock);
    // Null for "not found": a refusal would roll back the delete of the earlier customer's device.
    const kept = await this.deps.unitOfWork.run<CustomerPushDevice | null, never>(
      market,
      async () => {
        const known = await customerDevices.findByEndpoint(market, endpointHash);
        if (known === null) return ok(null);
        const live = Temporal.Instant.compare(known.renewedAt, edge) >= 0;
        if (known.accountId !== accountId || !live || !consent.value.granted) {
          await customerDevices.remove(market, known.accountId, known.id);
          return ok(null);
        }
        const device: CustomerPushDevice = {
          ...known,
          sessionId,
          sealed,
          device: input.device,
          renewedAt: clock.now(),
        };
        // A campaign's send may have deleted it meanwhile, seeing its earlier session signed out.
        return ok((await customerDevices.renew(market, device)) ? device : null);
      },
    );
    if (!kept.ok) return kept;
    return kept.value === null
      ? err({ code: 'notifications.push-device-not-found' })
      : ok(viewOfCustomerDevice(kept.value, sessionId));
  }
}
