import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_MEMBER_VIEW } from '../../contracts/permissions';
import type { MembersDependencies, MembersFailure } from '../members-dependencies';
import { customersWithPoints } from '../member-list-flow';
interface Found {
  readonly accountIds: readonly Id<'Account'>[];
  readonly more: boolean;
}
type Input = { readonly limit: number };

/** `loyalty.list-customers-with-points`: who has usable points, to filter customers by. Facade only. */
export class ListCustomersWithPoints extends UseCase<Input, Found, MembersFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.list-customers-with-points',
    rule: { kind: 'permissions', allOf: [LOYALTY_MEMBER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembersDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Found, MembersFailure>> {
    return customersWithPoints(this.deps, context, input.limit);
  }
}
