import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OrderAlertsReadDependencies } from '../store-settings/order-alerts';
import {
  phoneNotificationsOnFor,
  type PhoneNotificationsOnFailure,
  type PhoneNotificationsOnInput,
} from './phone-notifications-on.use-case';

/** `phoneNotificationsOn` for event handlers and jobs: rule `system`, the same answer. */
export class PhoneNotificationsOnSystem extends UseCase<
  PhoneNotificationsOnInput,
  ReadonlySet<Id<'Seller'>>,
  PhoneNotificationsOnFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.phone-notifications-on-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderAlertsReadDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    { sellerIds }: PhoneNotificationsOnInput,
  ): Promise<Result<ReadonlySet<Id<'Seller'>>, PhoneNotificationsOnFailure>> {
    return phoneNotificationsOnFor(this.deps, context, sellerIds);
  }
}
