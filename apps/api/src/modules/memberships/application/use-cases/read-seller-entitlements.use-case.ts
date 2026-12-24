import { ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { emptyEntitlements, type SellerEntitlements } from '../../contracts/memberships.facade';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import { readEntitlements } from '../memberships-flow';

/**
 * `memberships.read-seller-entitlements`: the single entitlement answer for a seller, for the
 * system actor (a job or a consumed event; the seller comes from the owning aggregate). A malformed
 * id answers the empty entitlements. Rule `system`.
 */
export class ReadSellerEntitlements extends UseCase<
  { readonly sellerId: Id<'Seller'> },
  SellerEntitlements,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.read-seller-entitlements',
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
    input: { readonly sellerId: Id<'Seller'> },
  ): Promise<Result<SellerEntitlements, MembershipsFailure>> {
    if (!parseId(input?.sellerId).ok) return ok(emptyEntitlements(input?.sellerId));
    return ok(await readEntitlements(this.deps, context, input.sellerId));
  }
}
