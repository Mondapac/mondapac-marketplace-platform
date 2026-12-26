import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EndingPoints } from '../../contracts/loyalty-ending.facade';
import { readBuyerEndingPoints, type EndPointsDependencies } from '../end-points-flow';
import type { LoyaltyFailure } from '../loyalty-failure';

/** `loyalty.read-ending-points`: what ends soon of one buyer's points, as it is now. Rule `system`: asked again before each reminder (marketing PR 6.7). */
export class ReadEndingPoints extends UseCase<
  { readonly accountId: Id<'Account'> },
  EndingPoints | null,
  LoyaltyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.read-ending-points',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: EndPointsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    { accountId }: { readonly accountId: Id<'Account'> },
  ): Promise<Result<EndingPoints | null, LoyaltyFailure>> {
    return readBuyerEndingPoints(this.deps, context, accountId);
  }
}
