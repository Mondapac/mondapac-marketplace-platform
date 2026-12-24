import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MemberBenefits, MemberSubject } from '../../contracts/memberships.facade';
import { readMemberBenefits } from '../member-reads';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

/**
 * `memberships.read-own-member-benefits`: what the plans of the caller give: a buyer for its own
 * account, a seller account for its own seller (also while the seller is not approved, like
 * `memberships.read-own-entitlements`). Any other subject is `access.denied`. Rule `own-resources`.
 */
export class ReadOwnMemberBenefits extends UseCase<
  { readonly subject: MemberSubject },
  MemberBenefits,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.read-own-member-benefits',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'allow',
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
    const actor = context.actor;
    const own =
      actor.kind === 'authenticated' &&
      (subject.kind === 'buyer'
        ? actor.population === 'customer' && actor.accountId === subject.accountId
        : actor.population === 'seller' &&
          actor.sellerId !== null &&
          actor.sellerId === subject.sellerId);
    if (!own) return err({ code: 'access.denied' });
    return ok(await readMemberBenefits(this.deps, context, subject));
  }
}
