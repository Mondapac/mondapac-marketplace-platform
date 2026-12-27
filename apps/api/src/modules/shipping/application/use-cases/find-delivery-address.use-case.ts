import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  accountOf,
  placeAtPin,
  type AddressSearchDependencies,
  type AddressSearchFailure,
} from '../address-search';
import type { FoundPlace } from '../ports/address-search';

/**
 * `shipping.find-delivery-address`: the street address nearest to the pin of a signed-in buyer who adds
 * a delivery address, to check and correct before it is saved. The service lets nobody store this
 * answer: the save asks {@link KeepBuyerAddress}.
 */
export class FindDeliveryAddress extends UseCase<
  { readonly point: unknown },
  FoundPlace | null,
  AddressSearchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.find-delivery-address',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AddressSearchDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { point }: { readonly point: unknown },
  ): Promise<Result<FoundPlace | null, AddressSearchFailure>> {
    const account = accountOf(context, 'customer');
    return account.ok ? placeAtPin(this.deps, context, point, account.value) : account;
  }
}
