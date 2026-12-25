import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LoyaltyDependencies } from '../loyalty-dependencies';
import { forgetBuyer } from '../points-ledger';

export type ForgetPointsBuyerFailure =
  { readonly code: 'access.denied' } | { readonly code: 'validation.failed' };

/**
 * `loyalty.forget-points-buyer`: account erasure ends the buyer's points and closes the account
 * (marketing plan R22). Rule `system`: the customers deletion job calls it through the loyalty
 * privacy facade, after identity erased the account. Safe to run twice. Not exposed over HTTP.
 */
export class ForgetPointsBuyer extends UseCase<
  { readonly accountId: Id<'Account'> },
  { readonly closed: boolean },
  ForgetPointsBuyerFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.forget-points-buyer',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LoyaltyDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly accountId: Id<'Account'> },
  ): Promise<Result<{ readonly closed: boolean }, ForgetPointsBuyerFailure>> {
    if (!parseId(input?.accountId).ok) return err({ code: 'validation.failed' });
    return ok(await forgetBuyer(this.deps, context.market, input.accountId));
  }
}
