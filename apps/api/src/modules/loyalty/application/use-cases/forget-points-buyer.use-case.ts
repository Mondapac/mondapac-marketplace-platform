import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LoyaltyDependencies } from '../loyalty-dependencies';
import type { LoyaltyFailure } from '../loyalty-failure';
import { forgetBuyer } from '../points-ledger';

/**
 * `loyalty.forget-points-buyer`: account erasure ends the buyer's points and closes the account
 * (marketing plan R22). Rule `system`: the customers deletion job calls it through the loyalty
 * privacy facade, after identity erased the account. Safe to run twice. Not exposed over HTTP.
 */
export class ForgetPointsBuyer extends UseCase<
  { readonly accountId: Id<'Account'> },
  { readonly closed: boolean },
  LoyaltyFailure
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
  ): Promise<Result<{ readonly closed: boolean }, LoyaltyFailure>> {
    if (!parseId(input?.accountId).ok) return err({ code: 'validation.failed' });
    return ok(await forgetBuyer(this.deps, context.market, input.accountId));
  }
}
