import { ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SHIPPING_CARRIER_DELIVERY_VIEW } from '../../../shipping';

/**
 * `reporting.delivery-costs-view-probe`: asks the gate whether the caller holds shipping's key
 * `shipping.carrier-delivery.view`, for the cost figures of the Deliveries list. Reads and writes
 * nothing; `access.denied` means "no".
 */
export class DeliveryCostsViewProbe extends UseCase<
  Record<string, never>,
  { readonly held: true },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.delivery-costs-view-probe',
    rule: { kind: 'permissions', allOf: [SHIPPING_CARRIER_DELIVERY_VIEW.key] },
  };

  constructor(gate: UseCaseGate) {
    super(gate);
  }

  protected handle(): Promise<Result<{ readonly held: true }, { readonly code: 'access.denied' }>> {
    return Promise.resolve(ok({ held: true }));
  }
}
