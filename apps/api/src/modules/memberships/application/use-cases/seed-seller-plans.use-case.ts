import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PlanVersionCaughtUp, SellerPlansSeeded } from '../../domain/audit';
import { SELLER_PLANS } from '../../domain/plans';
import { SELLER_PROGRAM_KEY, SELLER_PROGRAM_NAME } from '../../domain/programs';
import { benefitsOfRows, sameBenefits, withNewerRows } from '../../domain/seller-plan-benefits';
import { plainContent } from '../../domain/version-content';
import { publishBenefits } from '../live-plans';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

export interface SeedSellerPlansResult {
  /** Plans this run made with their version 1; 0 when the Market had its program. */
  readonly seeded: number;
  /** Plans that got a version with values an older release had written. */
  readonly caughtUp: number;
}

/**
 * `memberships.seed-seller-plans` (ADR-0063 decision 6): moves the Market's three seller plans to
 * the plan builder. Rule `system`, run per hosted Market at worker start and then hourly. The first
 * run makes the program `seller-plans` (on: these plans are in force today) and Starter, Pro and
 * Business with version 1, which gives exactly what the plan gives at that moment. Later runs write
 * nothing, unless a release that knows only `plan_entitlements` changed a row after the live version
 * was published: then the values that differ are published as the next version. One serializable
 * unit, so an admin's change at the same time is in one or the other; safe to run twice and
 * concurrently (the program's unique key).
 */
export class SeedSellerPlans extends UseCase<
  Record<string, never>,
  SeedSellerPlansResult,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.seed-seller-plans',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SeedSellerPlans');

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SeedSellerPlansResult, MembershipsFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const now = this.deps.clock.now();
    const result = await this.deps.unitOfWork.run<SeedSellerPlansResult, MembershipsFailure>(
      context.market,
      async () => {
        const seeded = await this.seed(context, now);
        return ok({ seeded, caughtUp: seeded > 0 ? 0 : await this.catchUp(context, now) });
      },
      { isolation: 'serializable' },
    );
    if (result.ok && (result.value.seeded > 0 || result.value.caughtUp > 0)) {
      this.#logger.log({
        msg: 'memberships.seed-seller-plans',
        ...result.value,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
    }
    return result;
  }

  private async seed(context: CallContext, now: Temporal.Instant): Promise<number> {
    const { market } = context;
    const { planBuilder, memberships, marketFacts, audit, ids } = this.deps;
    const programId = ids.next<'MembershipProgram'>();
    const added = await planBuilder.addProgram(market, {
      id: programId,
      key: SELLER_PROGRAM_KEY,
      name: SELLER_PROGRAM_NAME,
      audience: 'seller',
      timeZone: marketFacts.of(market).timeZone,
      status: 'on',
      version: 1,
      createdAt: now,
      createdBy: null,
    });
    if (!added) return 0;
    const rows = await memberships.planEntitlements(market);
    for (const [index, plan] of SELLER_PLANS.entries()) {
      const planId = ids.next<'MembershipPlan'>();
      const written =
        (await planBuilder.addPlan(market, {
          id: planId,
          programId,
          key: plan.code,
          rank: index + 1,
          isDefault: plan.isDefault,
          retiredAt: null,
          version: 1,
          createdAt: now,
          createdBy: null,
        })) &&
        (await planBuilder.addPublishedVersion(market, {
          id: ids.next<'MembershipPlanVersion'>(),
          planId,
          number: 1,
          content: plainContent(plan.name, benefitsOfRows(plan.code, rows)),
          publishedAt: now,
          publishedBy: null,
          offers: [],
          reason: null,
          appliesToMembers: false,
        }));
      // The program is new in this unit, so nothing can hold these keys: commit nothing.
      if (!written) throw new Error('memberships.seed-seller-plans: a new plan was not written');
    }
    await audit.record(
      context,
      SellerPlansSeeded.entry(programId, { after: { plans: SELLER_PLANS.length } }),
    );
    return SELLER_PLANS.length;
  }

  private async catchUp(context: CallContext, now: Temporal.Instant): Promise<number> {
    const { market } = context;
    const { planBuilder, memberships, audit } = this.deps;
    const rows = await memberships.planEntitlements(market);
    let caughtUp = 0;
    for (const plan of await planBuilder.allLivePlans(market, SELLER_PROGRAM_KEY)) {
      const code = SELLER_PLANS.find((entry) => entry.code === plan.key)?.code;
      if (code === undefined) continue;
      const { benefits, publishedAt } = plan.version;
      const merged = withNewerRows(benefits, rows, code, publishedAt);
      if (sameBenefits(merged, benefits)) continue;
      // Serializable: a publish between the read and this lock ends the attempt, and it is retried.
      if (!(await planBuilder.lockPlan(market, plan.id))) continue;
      const number = await publishBenefits(this.deps, market, plan, merged, now, null);
      if (number === null) continue;
      await audit.record(
        context,
        PlanVersionCaughtUp.entry(plan.id, { after: { plan: code, number } }),
      );
      caughtUp += 1;
    }
    return caughtUp;
  }
}
