import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SellerEntitlements } from '../../contracts/memberships.facade';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import { readEntitlements } from '../memberships-flow';

/**
 * `memberships.read-own-entitlements`: the single entitlement answer for the calling seller
 * account's own seller (the seller from the session, never from input), also while the seller is
 * not approved (the seller panel shows "Available on Pro" to it). Any other population answers
 * null. A store that cannot be read answers the default plan and no entitlement. Rule
 * `own-resources`.
 */
export class ReadOwnEntitlements extends UseCase<
  Record<string, never>,
  SellerEntitlements | null,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.read-own-entitlements',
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
  ): Promise<Result<SellerEntitlements | null, MembershipsFailure>> {
    const actor = context.actor;
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'seller' ||
      actor.sellerId === null
    ) {
      return ok(null);
    }
    return ok(await readEntitlements(this.deps, context, actor.sellerId));
  }
}
