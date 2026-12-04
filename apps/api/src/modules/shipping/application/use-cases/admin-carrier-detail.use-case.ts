import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type PermissionKey,
  type UseCaseGate,
} from '../../../../platform/authz';
import { SHIPPING_CARRIER_DELIVERY_VIEW } from '../../contracts/permissions';
import type { AdminCarrierDetailView } from '../../domain/admin-carrier-detail';
import {
  readAdminCarrierDetail,
  type AdminCarrierDetailFailure,
} from '../admin-carrier-detail-flow';
import type { ShippingDependencies } from '../shipping-dependencies';

/**
 * The key `ordering` owns for the admin order page, named here by its string because shipping may
 * not import `ordering` (it depends on shipping's facade). The carrier reference and the tracking
 * link are lookup keys at the fleet, so an admin who cannot open the order never gets them.
 * `ordering` declares the key; a contract test checks it stays declared.
 */
export const ORDERING_ORDER_VIEW_KEY = 'ordering.order.view' as PermissionKey;

/**
 * `shipping.admin-carrier-detail`: the courier and fleet cost of one seller order, for the
 * delivery section of the admin order page. Rule `permissions [shipping.carrier-delivery.view,
 * ordering.order.view]` under the admin's own context (never `system`, never `own-resources`), so
 * a seller or customer actor is always refused. Not exposed over HTTP; `ordering` calls it
 * through the facade.
 */
export class AdminCarrierDetail extends UseCase<
  { readonly sellerOrderId: unknown },
  AdminCarrierDetailView | null,
  AdminCarrierDetailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.admin-carrier-detail',
    rule: {
      kind: 'permissions',
      allOf: [SHIPPING_CARRIER_DELIVERY_VIEW.key, ORDERING_ORDER_VIEW_KEY],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShippingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly sellerOrderId: unknown },
  ): Promise<Result<AdminCarrierDetailView | null, AdminCarrierDetailFailure>> {
    return readAdminCarrierDetail(this.deps, context, input);
  }
}
