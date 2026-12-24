import { ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MemberBenefits, MemberSubject } from '../../contracts/memberships.facade';
import { readMemberBenefits } from '../member-reads';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

/**
 * `memberships.read-member-benefits`: what the plans of a buyer or a seller give, for the system
 * actor (the member from the owning aggregate). A malformed id answers `unknown`. Rule `system`.
 */
export class ReadMemberBenefits extends UseCase<
  { readonly subject: MemberSubject },
  MemberBenefits,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.read-member-benefits',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { subject }: { readonly subject: MemberSubject },
  ): Promise<Result<MemberBenefits, MembershipsFailure>> {
    const id = subject.kind === 'buyer' ? subject.accountId : subject.sellerId;
    if (!parseId(id).ok) return ok({ state: 'unknown' });
    return ok(await readMemberBenefits(this.deps, context, subject));
  }
}
