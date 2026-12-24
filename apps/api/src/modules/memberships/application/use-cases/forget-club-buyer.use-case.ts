import { err, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CountingDependencies } from '../counting/counting-dependencies';
import { forgetBuyer, type CountingFailure } from '../counting/counting-flow';

/**
 * `memberships.forget-club-buyer`: account erasure deletes every counted order of the buyer. Rule
 * `system`: the customers deletion job calls it through the memberships privacy facade, after
 * identity erased the account. Safe to run twice. Not exposed over HTTP.
 */
export class ForgetClubBuyer extends UseCase<
  { readonly accountId: Id<'Account'> },
  { readonly orders: number },
  CountingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.forget-club-buyer',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CountingDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly accountId: Id<'Account'> },
  ): Promise<Result<{ readonly orders: number }, CountingFailure>> {
    if (!parseId(input?.accountId).ok) return err({ code: 'validation.failed' });
    return forgetBuyer(this.deps, context.market, input.accountId);
  }
}
