import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { ReadOwnEntitlements } from '../application/use-cases/read-own-entitlements.use-case';
import type { ReadSellerEntitlements } from '../application/use-cases/read-seller-entitlements.use-case';
import {
  emptyEntitlements,
  type MembershipsFacade,
  type SellerEntitlements,
} from '../contracts/memberships.facade';

/**
 * {@link MembershipsFacade} over `memberships.read-own-entitlements` and
 * `memberships.read-seller-entitlements`. A refused call answers like an unreadable store: the
 * default plan and no entitlement (own: null for a caller that is not a seller).
 */
export class MembershipsFacadeImplementation implements MembershipsFacade {
  constructor(
    private readonly own: ReadOwnEntitlements,
    private readonly ofSeller: ReadSellerEntitlements,
  ) {}

  async ownEntitlements(context: CallContext): Promise<SellerEntitlements | null> {
    const result = await this.own.execute(context, {});
    if (result.ok) return result.value;
    const actor = context.actor;
    return actor.kind === 'authenticated' && actor.sellerId !== null
      ? emptyEntitlements(actor.sellerId)
      : null;
  }

  async sellerEntitlements(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<SellerEntitlements> {
    const result = await this.ofSeller.execute(context, { sellerId });
    return result.ok ? result.value : emptyEntitlements(sellerId);
  }
}
