import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AccountSource } from '../../domain/source';
import { ownAccountSource, type SourceDependencies, type SourceFailure } from '../source-flow';

/**
 * `marketing.read-own-account-source`: who brought the signed-in customer, or null. Rule
 * `own-resources`; the account is the session's. For the server only. Not exposed over HTTP.
 */
export class ReadOwnAccountSource extends UseCase<
  Record<string, never>,
  AccountSource | null,
  SourceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.read-own-account-source',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SourceDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<AccountSource | null, SourceFailure>> {
    return ownAccountSource(this.deps, context);
  }
}
