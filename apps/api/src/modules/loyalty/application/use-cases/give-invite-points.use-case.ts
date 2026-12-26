import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { INVITE_SIDES } from '../../domain/ledger';
import { giveForInvite, type InviteGift, type InviteGiftOutcome } from '../invite-points-flow';
import type { LoyaltyDependencies } from '../loyalty-dependencies';
import type { LoyaltyFailure } from '../loyalty-failure';

/**
 * `loyalty.give-invite-points`: gives one side of a rewarded referral its points (marketing PR 6.7).
 * Rule `system`: only the event of promotions starts it. Safe to repeat.
 */
export class GiveInvitePoints extends UseCase<InviteGift, InviteGiftOutcome, LoyaltyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.give-invite-points',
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
    gift: InviteGift,
  ): Promise<Result<InviteGiftOutcome, LoyaltyFailure>> {
    const isGift =
      parseId(gift?.referralId).ok &&
      parseId(gift.accountId).ok &&
      INVITE_SIDES.includes(gift.side) &&
      Number.isSafeInteger(gift.points) &&
      gift.points > 0;
    if (!isGift) return err({ code: 'validation.failed' });
    return ok(await giveForInvite(this.deps, context, gift));
  }
}
