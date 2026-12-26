import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EndingPointsPage } from '../../contracts/loyalty-ending.facade';
import { readEndingPoints, type EndPointsDependencies } from '../end-points-flow';
import type { LoyaltyFailure } from '../loyalty-failure';

/** `loyalty.list-ending-points`: the buyers whose unused points end soon, by id, a page at a time. Rule `system`: the reminders of notifications (marketing PR 6.7). */
export class ListEndingPoints extends UseCase<
  { readonly after: Id<'Account'> | null; readonly limit: number },
  EndingPointsPage | null,
  LoyaltyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.list-ending-points',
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
    page: { readonly after: Id<'Account'> | null; readonly limit: number },
  ): Promise<Result<EndingPointsPage | null, LoyaltyFailure>> {
    return readEndingPoints(this.deps, context, page);
  }
}
