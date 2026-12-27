import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CUSTOMER_PUSH_DEVICES_PER_ACCOUNT } from '../../domain/customer-push';
import type { MarketingMailLimits } from '../../domain/marketing-mail-limits';
import {
  customerPublicKey,
  customerPushEdge,
  pushCustomerOf,
  viewOfCustomerDevice,
  type CustomerPushDependencies,
  type CustomerPushDeviceView,
} from '../customer-push-flow';

export interface OwnCustomerPushDevices {
  /** What the browser subscribes with; null: notifications are off in this Market. */
  readonly publicKey: string | null;
  readonly limit: number;
  /** What the customer is promised beside the switch; null: no rule, or it cannot be read now. */
  readonly marketing: (MarketingMailLimits & { readonly timeZone: string }) | null;
  /** Whether the customer agrees to marketing notifications now. */
  readonly granted: boolean;
  /** The customer's own devices, newest first. */
  readonly devices: readonly CustomerPushDeviceView[];
}

/**
 * The signed-in customer's devices with marketing notifications on, their consent, and what the
 * browser needs to add this one (marketing plan PR 5.5). Rule `own-resources`: the account is the
 * session's; an acting-as session is refused.
 */
export class ListOwnCustomerPushDevices extends UseCase<
  Record<string, never>,
  OwnCustomerPushDevices,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.list-own-customer-push-devices',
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
  ): Promise<Result<OwnCustomerPushDevices, { readonly code: 'access.denied' }>> {
    const { market } = context;
    const customer = pushCustomerOf(context);
    if (customer === null) return err({ code: 'access.denied' });
    const consent = await this.deps.legal.ownPushConsent(context);
    if (!consent.ok) return err({ code: 'access.denied' });
    const limits = await this.deps.rules.inForce(context);
    const edge = customerPushEdge(this.deps.clock);
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.customerDevices.ofAccount(market, customer.accountId, edge)),
      { readOnly: true },
    );
    if (!read.ok) return read;
    return ok({
      publicKey: await customerPublicKey(this.deps, context),
      limit: CUSTOMER_PUSH_DEVICES_PER_ACCOUNT,
      marketing:
        limits === null ? null : { ...limits, timeZone: this.deps.policy.marketTimezone(market) },
      granted: consent.value.granted,
      devices: read.value.map((device) => viewOfCustomerDevice(device, customer.sessionId)),
    });
  }
}
