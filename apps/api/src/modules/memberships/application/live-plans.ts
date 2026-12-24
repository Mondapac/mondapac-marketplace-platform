import { pickText } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PlanRef } from '../contracts/memberships.facade';
import { SELLER_PROGRAM_KEY } from '../domain/programs';
import { withBenefit, withNewerRows } from '../domain/seller-plan-benefits';
import type { BenefitUse } from '../domain/version-content';
import type { MembershipsDependencies } from './memberships-dependencies';
import type { PlanEntitlementRecord } from './ports/memberships.repository';
import type { LivePlan, LiveVersion } from './ports/plan-builder.repository';

// The live versions of the seller plans (ADR-0063): the read behind the entitlement answer, and the
// publish behind today's page while both sets of tables are written.

/**
 * The live plan of a seller whose plan row says `planCode` (null: no row): that plan, else the
 * program's default plan. Null only while the Market's plans are not seeded.
 */
export async function livePlanFor(
  deps: MembershipsDependencies,
  market: MarketContext,
  planCode: string | null,
): Promise<LivePlan | null> {
  const plans = await deps.planBuilder.livePlans(market, SELLER_PROGRAM_KEY, planCode);
  return (
    plans.find((plan) => plan.key === planCode) ?? plans.find((plan) => plan.isDefault) ?? null
  );
}

/** The plan as a panel names it (panels are English; else the Market's language, else its key). */
export function planRefOf(
  deps: MembershipsDependencies,
  market: MarketContext,
  plan: Pick<LivePlan, 'id' | 'key'> & { readonly version: LiveVersion | null },
): PlanRef {
  const names = plan.version?.content.presentation?.names;
  return {
    id: plan.id,
    key: plan.key,
    name: pickText(names, 'en', deps.marketFacts.of(market).defaultLocale) ?? plan.key,
  };
}

/** Publishes the next version of a locked plan: the live content with other benefits. */
export async function publishBenefits(
  deps: MembershipsDependencies,
  market: MarketContext,
  live: LivePlan,
  benefits: readonly BenefitUse[],
  at: Temporal.Instant,
  by: Id<'Account'> | null,
): Promise<number | null> {
  // Offers are fixed with their version and this path cannot carry them over. No seller plan has
  // one before phase 5, when today's page is gone (build PR 0.4).
  if (live.version.offers.length > 0) return null;
  const number = live.version.number + 1;
  const added = await deps.planBuilder.addPublishedVersion(market, {
    id: deps.ids.next<'MembershipPlanVersion'>(),
    planId: live.id,
    number,
    content: { ...live.version.content, benefits },
    publishedAt: at,
    publishedBy: by,
  });
  return added ? number : null;
}

/**
 * Publishes a version of the plan with the entitlement row the caller just wrote, in the caller's
 * unit. True, with nothing written, while the Market is not seeded: the seed will copy the row.
 */
export async function publishEntitlement(
  deps: MembershipsDependencies,
  market: MarketContext,
  row: PlanEntitlementRecord,
): Promise<boolean> {
  const find = async () =>
    (await deps.planBuilder.livePlans(market, SELLER_PROGRAM_KEY, row.planCode)).find(
      (plan) => plan.key === row.planCode,
    );
  const found = await find();
  if (found === undefined) return true;
  if (!(await deps.planBuilder.lockPlan(market, found.id))) return false;
  const live = await find();
  if (live === undefined) return false;
  const rows = await deps.memberships.planEntitlements(market);
  const benefits = withBenefit(
    withNewerRows(live.version.benefits, rows, row.planCode, live.version.publishedAt),
    row.entitlementKey,
    row.value,
  );
  return (
    (await publishBenefits(deps, market, live, benefits, row.updatedAt, row.updatedBy)) !== null
  );
}
