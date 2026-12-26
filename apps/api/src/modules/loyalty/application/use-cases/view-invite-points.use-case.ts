import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { InvitePointsProgram } from '../../contracts/loyalty-invites.facade';
import { readInvitePoints, type InvitePointsDependencies } from '../invite-points-flow';
import type { LoyaltyFailure } from '../loyalty-failure';

/**
 * `loyalty.view-invite-points`: whether points can be given for an invite and what they are worth, asked
 * through promotions for buyers, visitors and admins. Rule `anonymous`. Not exposed over HTTP.
 */
export class ViewInvitePoints extends UseCase<
  Record<string, never>,
  InvitePointsProgram,
  LoyaltyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.view-invite-points',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: InvitePointsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<InvitePointsProgram, LoyaltyFailure>> {
    return readInvitePoints(this.deps, context);
  }
}
