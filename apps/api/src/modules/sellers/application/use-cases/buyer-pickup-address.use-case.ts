import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BuyerPickupAddress } from '../../contracts/sellers.facade';
import {
  readCarrierPickup,
  type CarrierPickupDependencies,
  type CarrierPickupFailure,
  type CarrierPickupInput,
} from './carrier-pickup.use-case';

/**
 * `sellers.buyer-pickup-address` (seller panel upgrade 0.2): the operating address of a seller's
 * **approved** revision, for the signed-in customer who collects a paid order there. The same
 * audited decrypting read as `sellers.carrier-pickup`; the `sellers.pickup-address.read-by-buyer`
 * row names the customer and the seller order. Only the address leaves: no phone, store name or
 * legal name.
 *
 * sellers does not know orders, so it cannot check that the customer may see this address: the
 * CALLER must first have found the seller order among that customer's own paid pickups (ordering's
 * `ordering.view-pickup-addresses` is the one caller). Any actor but a customer is
 * `access.denied`. Not exposed over HTTP.
 */
export class BuyerPickupAddressRead extends UseCase<
  CarrierPickupInput,
  BuyerPickupAddress,
  CarrierPickupFailure | { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.buyer-pickup-address',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CarrierPickupDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CarrierPickupInput,
  ): Promise<
    Result<BuyerPickupAddress, CarrierPickupFailure | { readonly code: 'access.denied' }>
  > {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'customer') {
      return err({ code: 'access.denied' });
    }
    const read = await readCarrierPickup(this.deps, context, input, 'buyer');
    if (!read.ok) return read;
    const { sellerId, operatingAddress } = read.value;
    return ok({ sellerId, operatingAddress });
  }
}
