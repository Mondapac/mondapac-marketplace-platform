import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LEGAL_SELLER_TERMS_ACCEPT } from '../../contracts/permissions';
import type {
  AcceptedVersions,
  AcceptSellerDocumentsFailure,
  SellerAcceptance,
} from '../../contracts/seller-acceptance.facade';
import { acceptSellerTerms, type SellerAcceptanceDependencies } from '../seller-acceptance-flow';

/**
 * `legal.accept-seller-terms`: the Seller Owner of an approved seller accepts a new version of the
 * Seller terms (rule `permissions [legal.seller-terms.accept]`). Called by sellers; not exposed over
 * HTTP.
 */
export class AcceptSellerTerms extends UseCase<
  Pick<AcceptedVersions, 'sellerTerms'>,
  SellerAcceptance,
  AcceptSellerDocumentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'legal.accept-seller-terms',
    rule: { kind: 'permissions', allOf: [LEGAL_SELLER_TERMS_ACCEPT.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerAcceptanceDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Pick<AcceptedVersions, 'sellerTerms'>) {
    return acceptSellerTerms(this.deps, context, input);
  }
}
