import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LoyaltyFailure } from '../loyalty-failure';
import { makeReward, type MakeOutcome } from '../make-reward';
import type { MakeRewardDependencies } from '../redemption-dependencies';

type Input = { readonly redemptionId: Id<'LoyaltyRedemption'> };

/**
 * `loyalty.make-redeemed-reward`: makes the reward of one redemption right after its points were
 * taken, or gives the points back. Rule `system`. Safe to repeat.
 */
export class MakeRedeemedReward extends UseCase<Input, MakeOutcome, LoyaltyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.make-redeemed-reward',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MakeRewardDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<MakeOutcome, LoyaltyFailure>> {
    if (!parseId(input?.redemptionId).ok) return err({ code: 'validation.failed' });
    return ok(await makeReward(this.deps, context, input.redemptionId));
  }
}
