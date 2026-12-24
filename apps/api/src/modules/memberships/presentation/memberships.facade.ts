import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { ReadOwnEntitlements } from '../application/use-cases/read-own-entitlements.use-case';
import type { ReadSellerEntitlements } from '../application/use-cases/read-seller-entitlements.use-case';
import type { ReadBuyerLevel } from '../application/use-cases/read-buyer-level.use-case';
import type { ReadMemberBenefits } from '../application/use-cases/read-member-benefits.use-case';
import type { ReadOwnBuyerLevel } from '../application/use-cases/read-own-buyer-level.use-case';
import type { ReadOwnMemberBenefits } from '../application/use-cases/read-own-member-benefits.use-case';
import {
  emptyEntitlements,
  type BuyerLevel,
  type MemberBenefits,
  type MemberSubject,
  type MembershipsFacade,
  type SellerEntitlements,
} from '../contracts/memberships.facade';

export interface MembershipsReads {
  readonly own: ReadOwnEntitlements;
  readonly ofSeller: ReadSellerEntitlements;
  readonly ownLevel: ReadOwnBuyerLevel;
  readonly levelOf: ReadBuyerLevel;
  readonly ownBenefits: ReadOwnMemberBenefits;
  readonly benefitsOf: ReadMemberBenefits;
}

/**
 * {@link MembershipsFacade} over the read use cases. A refused call answers like an unreadable store:
 * the default plan and no entitlement (own: null for a caller that is not a seller), or `unknown`.
 */
export class MembershipsFacadeImplementation implements MembershipsFacade {
  constructor(private readonly reads: MembershipsReads) {}

  async ownEntitlements(context: CallContext): Promise<SellerEntitlements | null> {
    const result = await this.reads.own.execute(context, {});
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
    const result = await this.reads.ofSeller.execute(context, { sellerId });
    return result.ok ? result.value : emptyEntitlements(sellerId);
  }

  async buyerLevel(context: CallContext, accountId: Id<'Account'>): Promise<BuyerLevel> {
    const read = context.actor.kind === 'system' ? this.reads.levelOf : this.reads.ownLevel;
    const result = await read.execute(context, { accountId });
    return result.ok ? result.value : { state: 'unknown' };
  }

  async memberBenefits(context: CallContext, subject: MemberSubject): Promise<MemberBenefits> {
    const read = context.actor.kind === 'system' ? this.reads.benefitsOf : this.reads.ownBenefits;
    const result = await read.execute(context, { subject });
    return result.ok ? result.value : { state: 'unknown' };
  }
}
