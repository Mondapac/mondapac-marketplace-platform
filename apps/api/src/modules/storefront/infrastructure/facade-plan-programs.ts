import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { MembershipsFacade, PublicProgram } from '../../memberships';
import type { PlanPrograms } from '../application/ports/plan-programs';
import type { PageProgram } from '../domain/plan-modules';

const pageProgramOf = ({ id, audience, plans }: PublicProgram): PageProgram => ({
  id,
  audience,
  plans: plans.map((plan) => ({
    ...plan,
    offers: plan.offers.map((offer) => ({
      ...offer,
      price:
        offer.price === null
          ? null
          : { amount: offer.price.amount.toString(), currency: offer.price.currency },
    })),
  })),
});

/** {@link PlanPrograms} through the memberships facade; a fault reads as "no such program". */
export class FacadePlanPrograms implements PlanPrograms {
  constructor(private readonly memberships: MembershipsFacade) {}

  choices(context: CallContext) {
    return this.memberships.programChoices(context).catch(() => null);
  }

  async live(context: CallContext, programId: string, language: string | null) {
    const program = await this.memberships
      .publicProgram(context, programId, language)
      .catch(() => null);
    return program === null ? null : pageProgramOf(program);
  }

  async preview(
    context: CallContext,
    admin: { readonly accountId: Id<'Account'>; readonly sessionId: Id<'Session'> },
    programId: string,
  ) {
    const program = await this.memberships
      .previewProgram(context, admin, programId, null)
      .catch(() => null);
    return program === null ? null : { ...pageProgramOf(program), draft: program.draft };
  }
}
