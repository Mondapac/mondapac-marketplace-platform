import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_MEMBER_VIEW } from '../../contracts/permissions';
import type { MembersDependencies, MembersFailure } from '../members-dependencies';
import type { CustomerPoints } from '../../contracts/loyalty-members.facade';
import { customerPoints } from '../member-list-flow';
type Input = { readonly accountIds: readonly Id<'Account'>[] };

/** `loyalty.read-customer-points`: the points of the customers of an admin page. Facade only. */
export class ReadCustomerPoints extends UseCase<
  Input,
  ReadonlyMap<string, CustomerPoints>,
  MembersFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.read-customer-points',
    rule: { kind: 'permissions', allOf: [LOYALTY_MEMBER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembersDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<ReadonlyMap<string, CustomerPoints>, MembersFailure>> {
    return customerPoints(this.deps, context, input.accountIds);
  }
}
