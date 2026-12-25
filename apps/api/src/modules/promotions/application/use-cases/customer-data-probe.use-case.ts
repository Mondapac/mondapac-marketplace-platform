import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CUSTOMER_DATA_VIEW_KEY } from './list-customer-promotion-usages.use-case';

/**
 * `promotions.customer-data-probe`: asks the gate whether the caller holds
 * `customers.customers.view`. It reads and writes nothing. The admin list of coupons calls it to
 * decide whether a personal coupon says whose it is; `access.denied` means "no".
 */
export class CustomerDataProbe extends UseCase<
  Record<string, never>,
  { readonly held: true },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.customer-data-probe',
    rule: { kind: 'permissions', allOf: [CUSTOMER_DATA_VIEW_KEY] },
  };

  constructor(gate: UseCaseGate) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<{ readonly held: true }, { readonly code: 'access.denied' }>> {
    void context;
    return Promise.resolve(ok({ held: true }));
  }
}
