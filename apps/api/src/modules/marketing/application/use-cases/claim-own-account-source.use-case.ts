import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AccountSource, ClaimOutcome } from '../../domain/source';
import { claimOwnAccountSource, type SourceDependencies, type SourceFailure } from '../source-flow';

/**
 * `marketing.claim-own-account-source`: the signed-in customer's account gets its one source
 * (ADR-0065), claimed by `customers` or `promotions` once they have checked the invite link or the
 * code. Rule `own-resources`: the account is the session's; the source comes from the calling
 * module, never from a request. Not exposed over HTTP.
 */
export class ClaimOwnAccountSource extends UseCase<AccountSource, ClaimOutcome, SourceFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.claim-own-account-source',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SourceDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: AccountSource,
  ): Promise<Result<ClaimOutcome, SourceFailure>> {
    return claimOwnAccountSource(this.deps, context, input);
  }
}
