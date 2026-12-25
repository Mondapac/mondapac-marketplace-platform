import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { readBuyersWithPoints, type ChangeNoticeDependencies } from '../change-notice-flow';
import type { LoyaltyFailure } from '../loyalty-failure';

/** `loyalty.list-buyers-with-points`: the buyers a change of the program is announced to, by id, a page at a time. Ids only. Rule `system`. */
export class ListBuyersWithPoints extends UseCase<
  { readonly after: Id<'Account'> | null; readonly limit: number },
  readonly Id<'Account'>[],
  LoyaltyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.list-buyers-with-points',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ChangeNoticeDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    page: { readonly after: Id<'Account'> | null; readonly limit: number },
  ): Promise<Result<readonly Id<'Account'>[], LoyaltyFailure>> {
    return readBuyersWithPoints(this.deps, context, page);
  }
}
