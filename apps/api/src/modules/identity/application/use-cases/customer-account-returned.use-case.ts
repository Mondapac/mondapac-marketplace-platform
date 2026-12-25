import { err } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  readAccountReturned,
  type OwnAccountReturnedDependencies,
  type OwnAccountReturnedFailure,
} from './own-account-returned.use-case';

/**
 * `identity.customer-account-returned` (marketing 5.4): the answer of `identity.own-account-returned`
 * for the automatic welcome email, which a job sends when no customer is signed in, so the email
 * never promises a first-order discount the checkout would refuse. Rule `system`. A boolean only.
 */
export class CustomerAccountReturned extends UseCase<
  { readonly accountId: Id<'Account'> },
  boolean,
  OwnAccountReturnedFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.customer-account-returned',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnAccountReturnedDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly accountId: Id<'Account'> },
  ): Promise<Result<boolean, OwnAccountReturnedFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    return readAccountReturned(this.deps, context.market, input.accountId);
  }
}
