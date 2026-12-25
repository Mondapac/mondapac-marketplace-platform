import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LEGAL_SELLER_TERMS_ACCEPT } from '../../contracts/permissions';
import type {
  CurrentSellerDocuments,
  TermsUnavailable,
} from '../../contracts/seller-acceptance.facade';
import { viewSellerDocuments, type SellerAcceptanceDependencies } from '../seller-acceptance-flow';

/**
 * `legal.view-seller-documents`: the versions the Seller Owner is asked to accept now (rule
 * `permissions [legal.seller-terms.accept]`, allowed while not approved). Called by sellers; not
 * exposed over HTTP.
 */
export class ViewSellerDocuments extends UseCase<
  Record<string, never>,
  CurrentSellerDocuments,
  { readonly code: 'access.denied' } | TermsUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'legal.view-seller-documents',
    rule: { kind: 'permissions', allOf: [LEGAL_SELLER_TERMS_ACCEPT.key] },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerAcceptanceDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewSellerDocuments(this.deps, context);
  }
}
