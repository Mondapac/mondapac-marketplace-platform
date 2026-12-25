import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LEGAL_SELLER_ACCEPTANCE_VIEW } from '../../contracts/permissions';
import type { SellerAcceptance } from '../../contracts/seller-acceptance.facade';
import { readSellerAcceptance, type SellerAcceptanceDependencies } from '../seller-acceptance-flow';

/**
 * `legal.admin-seller-acceptance`: the acceptances an application of one seller names, for the
 * admin's page of the seller. Rule `permissions [legal.seller-acceptance.view]`. Facade only.
 */
export class AdminSellerAcceptance extends UseCase<
  { readonly sellerId: Id<'Seller'>; readonly ids: readonly Id<'SellerAcceptance'>[] },
  {
    readonly sellerTerms: SellerAcceptance | null;
    readonly licenceStatement: SellerAcceptance | null;
  },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'legal.admin-seller-acceptance',
    rule: { kind: 'permissions', allOf: [LEGAL_SELLER_ACCEPTANCE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerAcceptanceDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly sellerId: Id<'Seller'>; readonly ids: readonly Id<'SellerAcceptance'>[] },
  ) {
    return readSellerAcceptance(this.deps, context, input);
  }
}
