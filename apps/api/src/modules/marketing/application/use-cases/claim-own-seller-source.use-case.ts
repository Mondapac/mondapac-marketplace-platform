import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ClaimOutcome } from '../../domain/source';
import { claimOwnSellerSource, type SourceDependencies, type SourceFailure } from '../source-flow';

/**
 * `marketing.claim-own-seller-source`: the caller's own shop gets its one source, the shop that
 * referred it (ADR-0065). Rule `own-resources`: the shop is the session's. A shop is referred while
 * it signs up, so it need not be approved. Not exposed over HTTP.
 */
export class ClaimOwnSellerSource extends UseCase<
  { readonly referringSellerId: Id<'Seller'> },
  ClaimOutcome,
  SourceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.claim-own-seller-source',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SourceDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly referringSellerId: Id<'Seller'> },
  ): Promise<Result<ClaimOutcome, SourceFailure>> {
    return claimOwnSellerSource(this.deps, context, input.referringSellerId);
  }
}
