import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { CountBuyersOnPlans } from '../application/use-cases/count-buyers-on-plans.use-case';
import type { ListProgramChoices } from '../application/use-cases/list-program-choices.use-case';
import type { ReadOwnEntitlements } from '../application/use-cases/read-own-entitlements.use-case';
import type { ReadPreviewProgram } from '../application/use-cases/read-preview-program.use-case';
import type { ReadPublicProgram } from '../application/use-cases/read-public-program.use-case';
import type { ReadSellerEntitlements } from '../application/use-cases/read-seller-entitlements.use-case';
import type { ReadBuyerLevel } from '../application/use-cases/read-buyer-level.use-case';
import type { ReadMemberBenefits } from '../application/use-cases/read-member-benefits.use-case';
import type { ReadBuyerPlanAt } from '../application/use-cases/read-buyer-plan-at.use-case';
import type { ReadBuyerPlanNames } from '../application/use-cases/read-buyer-plan-names.use-case';
import type { ReadBuyerPlans } from '../application/use-cases/read-buyer-plans.use-case';
import type { ReadBuyersOnPlan } from '../application/use-cases/read-buyers-on-plan.use-case';
import type { ReadOwnBuyerLevel } from '../application/use-cases/read-own-buyer-level.use-case';
import type { ReadOwnMemberBenefits } from '../application/use-cases/read-own-member-benefits.use-case';
import {
  emptyEntitlements,
  type BuyerLevel,
  type BuyerPlanAt,
  type BuyerPlanName,
  type MemberBenefits,
  type MemberSubject,
  type MembershipsFacade,
  type PreviewProgram,
  type ProgramChoice,
  type PublicProgram,
  type SellerEntitlements,
} from '../contracts/memberships.facade';

export interface MembershipsReads {
  readonly own: ReadOwnEntitlements;
  readonly ofSeller: ReadSellerEntitlements;
  readonly ownLevel: ReadOwnBuyerLevel;
  readonly levelOf: ReadBuyerLevel;
  readonly ownBenefits: ReadOwnMemberBenefits;
  readonly benefitsOf: ReadMemberBenefits;
  readonly program: ReadPublicProgram;
  readonly preview: ReadPreviewProgram;
  readonly choices: ListProgramChoices;
  readonly planAt: ReadBuyerPlanAt;
  readonly planNames: ReadBuyerPlanNames;
  readonly buyerPlans: ReadBuyerPlans;
  readonly buyersOnPlan: ReadBuyersOnPlan;
  readonly buyerCounts: CountBuyersOnPlans;
}

/**
 * {@link MembershipsFacade} over the read use cases. A refused call answers like an unreadable store:
 * the default plan and no entitlement (own: null for a caller that is not a seller), `unknown`,
 * or no program. The admin reads of customers' plans pass the refusal on.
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

  async buyerPlanAt(
    context: CallContext,
    accountId: Id<'Account'>,
    at: Temporal.Instant,
  ): Promise<BuyerPlanAt> {
    const result = await this.reads.planAt.execute(context, { accountId, at });
    return result.ok ? result.value : { state: 'unknown' };
  }

  async memberBenefits(context: CallContext, subject: MemberSubject): Promise<MemberBenefits> {
    const read = context.actor.kind === 'system' ? this.reads.benefitsOf : this.reads.ownBenefits;
    const result = await read.execute(context, { subject });
    return result.ok ? result.value : { state: 'unknown' };
  }

  async publicProgram(
    context: CallContext,
    programId: string,
    language: string | null,
  ): Promise<PublicProgram | null> {
    const result = await this.reads.program.execute(context, { programId, language });
    return result.ok ? result.value : null;
  }

  async previewProgram(
    context: CallContext,
    admin: { readonly accountId: Id<'Account'>; readonly sessionId: Id<'Session'> },
    programId: string,
    language: string | null,
  ): Promise<PreviewProgram | null> {
    const result = await this.reads.preview.execute(context, { admin, programId, language });
    return result.ok ? result.value : null;
  }

  async programChoices(context: CallContext): Promise<readonly ProgramChoice[] | null> {
    const result = await this.reads.choices.execute(context, {});
    return result.ok ? result.value : null;
  }

  async buyerPlanNames(context: CallContext): Promise<ReadonlyMap<string, BuyerPlanName> | null> {
    const result = await this.reads.planNames.execute(context, {});
    return result.ok ? result.value : null;
  }

  adminBuyerPlans(context: CallContext, accountIds: readonly Id<'Account'>[]) {
    return this.reads.buyerPlans.execute(context, { accountIds });
  }

  adminBuyersOnPlan(context: CallContext, planId: Id<'MembershipPlan'>, limit: number) {
    return this.reads.buyersOnPlan.execute(context, { planId, limit });
  }

  adminBuyerCounts(context: CallContext, accountIds: readonly Id<'Account'>[]) {
    return this.reads.buyerCounts.execute(context, { accountIds });
  }
}
