import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LEGAL_SELLER_TERMS_ACCEPT } from '../../contracts/permissions';
import type {
  AcceptedVersions,
  AcceptSellerDocumentsFailure,
  SellerAcceptances,
} from '../../contracts/seller-acceptance.facade';
import {
  acceptSellerDocuments,
  type SellerAcceptanceDependencies,
} from '../seller-acceptance-flow';

/**
 * `legal.accept-seller-documents`: the Seller Owner accepts the published Seller terms and the
 * licence statement for their seller (rule `permissions [legal.seller-terms.accept]`, allowed
 * while not approved: it is part of the application). Called by sellers; not exposed over HTTP.
 */
export class AcceptSellerDocuments extends UseCase<
  AcceptedVersions,
  SellerAcceptances,
  AcceptSellerDocumentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'legal.accept-seller-documents',
    rule: { kind: 'permissions', allOf: [LEGAL_SELLER_TERMS_ACCEPT.key] },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerAcceptanceDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: AcceptedVersions) {
    return acceptSellerDocuments(this.deps, context, input);
  }
}
