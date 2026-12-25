import { err } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OwnPickupAddressView } from '../../domain/order-views';
import { customerAccountId } from '../customer-caller';
import { viewOwnPickupAddresses, type PickupAddressDependencies } from '../pickup-address-flow';
import type { ReadFailure } from '../read-flow';

/**
 * Where the signed-in customer collects the pickup parts of one of their own paid orders. Its own
 * read, apart from `ordering.view-order`: a seller's address is opened (and audited) only for the
 * order page that shows it.
 */
export class ViewPickupAddresses extends UseCase<
  { readonly orderId: unknown },
  readonly OwnPickupAddressView[],
  ReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.view-pickup-addresses',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PickupAddressDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: { readonly orderId: unknown }) {
    const accountId = customerAccountId(context);
    if (accountId === null) return err({ code: 'access.denied' } as const);
    return viewOwnPickupAddresses(this.deps, context, accountId, input);
  }
}
