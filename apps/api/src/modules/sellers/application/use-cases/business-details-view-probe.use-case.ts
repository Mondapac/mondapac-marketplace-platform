import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_BUSINESS_DETAILS_VIEW } from '../../contracts/permissions';

/**
 * `sellers.business-details-view-probe`: asks the gate whether the caller holds
 * `sellers.business-details.view`. It reads and writes nothing. The list limited by the seller map
 * calls it before it answers names for one postcode (ADR-0074 decision 7).
 */
export class BusinessDetailsViewProbe extends UseCase<
  Record<string, never>,
  { readonly held: true },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.business-details-view-probe',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_DETAILS_VIEW.key] },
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
