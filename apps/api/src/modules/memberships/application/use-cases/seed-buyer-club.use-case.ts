import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BuyerClubSeeded } from '../../domain/audit';
import { BUYER_CLUB_KEY, BUYER_CLUB_NAME, buyerClubPlans } from '../../domain/buyer-club';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

/**
 * `memberships.seed-buyer-club` (membership plan v5.2 section 5, build PR 0.2): makes the Market's
 * buyer club once, off, with Bronze, Silver and Gold as drafts for the admin to check and publish.
 * Nothing is published and nobody is let in. Rule `system`, run per hosted Market at worker start and
 * hourly; once the program exists it is the admin's, and this never writes to it again. Safe to run
 * concurrently (the program's unique key).
 */
export class SeedBuyerClub extends UseCase<
  Record<string, never>,
  { readonly seeded: number },
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.seed-buyer-club',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SeedBuyerClub');

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<{ readonly seeded: number }, MembershipsFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { planBuilder, marketFacts, audit, ids, clock, unitOfWork } = this.deps;
    const result = await unitOfWork.run<{ readonly seeded: number }, MembershipsFailure>(
      market,
      async () => {
        const now = clock.now();
        const facts = marketFacts.of(market);
        const programId = ids.next<'MembershipProgram'>();
        const added = await planBuilder.addProgram(market, {
          id: programId,
          key: BUYER_CLUB_KEY,
          name: BUYER_CLUB_NAME,
          audience: 'buyer',
          timeZone: facts.timeZone,
          status: 'off',
          version: 1,
          createdAt: now,
          createdBy: null,
        });
        if (!added) return ok({ seeded: 0 });
        const plans = buyerClubPlans(facts.currency);
        for (const [index, { key, draft }] of plans.entries()) {
          const planId = ids.next<'MembershipPlan'>();
          const { offers, ...content } = draft;
          const written =
            (await planBuilder.addPlan(market, {
              id: planId,
              programId,
              key,
              rank: index + 1,
              isDefault: index === 0,
              retiredAt: null,
              version: 1,
              createdAt: now,
              createdBy: null,
            })) &&
            (await planBuilder.addDraft(market, {
              id: ids.next<'MembershipPlanVersion'>(),
              planId,
              revision: 1,
              basedOnNumber: null,
              content,
              offers,
              updatedAt: now,
              updatedBy: null,
            }));
          // The program is new in this unit, so nothing can hold these keys: commit nothing.
          if (!written) throw new Error('memberships.seed-buyer-club: a new plan was not written');
        }
        await audit.record(
          context,
          BuyerClubSeeded.entry(programId, { after: { plans: plans.length } }),
        );
        return ok({ seeded: plans.length });
      },
    );
    if (result.ok && result.value.seeded > 0) {
      this.#logger.log({
        msg: 'memberships.seed-buyer-club',
        seeded: result.value.seeded,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return result;
  }
}
