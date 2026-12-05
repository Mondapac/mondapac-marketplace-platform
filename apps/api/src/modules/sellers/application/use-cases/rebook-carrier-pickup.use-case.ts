import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type PermissionKey,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { CarrierPickup } from '../../contracts/sellers.facade';
import {
  readCarrierPickup,
  type CarrierPickupDependencies,
  type CarrierPickupFailure,
  type CarrierPickupInput,
} from './carrier-pickup.use-case';

/**
 * The protected key `ordering` owns for "Book another courier", named here by its string because
 * sellers may not import `ordering`. A contract test pins the literal to ordering's declaration.
 */
export const ORDERING_DELIVERY_REBOOK_KEY = 'ordering.order.delivery-rebook' as PermissionKey;

/**
 * `sellers.rebook-carrier-pickup`: the same audited pickup read as `sellers.carrier-pickup`, for
 * shipping's `rebook-carrier-delivery` (Fulfilment phase 6). That booking runs under the admin who
 * asked ("Book another courier", a fresh two-step code spent by ordering first), not the system
 * actor, so it needs a read the admin can pass: rule `permissions [ordering.order.delivery-rebook]`.
 * The `sellers.pickup-details.read-for-carrier` audit row then names that admin. Not exposed over
 * HTTP; only shipping's pickup directory calls it, and only for a rebook.
 */
export class RebookCarrierPickupRead extends UseCase<
  CarrierPickupInput,
  CarrierPickup,
  CarrierPickupFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.rebook-carrier-pickup',
    rule: { kind: 'permissions', allOf: [ORDERING_DELIVERY_REBOOK_KEY] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CarrierPickupDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CarrierPickupInput,
  ): Promise<Result<CarrierPickup, CarrierPickupFailure>> {
    return readCarrierPickup(this.deps, context, input);
  }
}
