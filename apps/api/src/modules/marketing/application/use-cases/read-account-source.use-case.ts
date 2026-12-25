import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AccountSource } from '../../domain/source';
import { accountSourceOf, type SourceDependencies, type SourceFailure } from '../source-flow';

/**
 * `marketing.read-account-source`: who brought a customer, or null, when a referral is about to be
 * paid. Rule `system`. Not exposed over HTTP.
 */
export class ReadAccountSource extends UseCase<
  { readonly accountId: Id<'Account'> },
  AccountSource | null,
  SourceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.read-account-source',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SourceDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly accountId: Id<'Account'> },
  ): Promise<Result<AccountSource | null, SourceFailure>> {
    return accountSourceOf(this.deps, context, input.accountId);
  }
}
