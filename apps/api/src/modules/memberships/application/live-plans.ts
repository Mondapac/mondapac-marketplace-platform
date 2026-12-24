import { pickText } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PlanRef } from '../contracts/memberships.facade';
import { SELLER_PROGRAM_KEY } from '../domain/programs';
import type { BenefitUse } from '../domain/version-content';
import type { MembershipsDependencies } from './memberships-dependencies';
import type { LivePlan, LiveVersion } from './ports/plan-builder.repository';

// The live versions of the seller plans (ADR-0063): the read behind the entitlement answer, and the
// version the seed job writes for a value of an older release.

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
  const number = live.version.number + 1;
  const added = await deps.planBuilder.addPublishedVersion(market, {
    id: deps.ids.next<'MembershipPlanVersion'>(),
    planId: live.id,
    number,
    content: { ...live.version.content, benefits },
    offers: live.version.offers,
    publishedAt: at,
    publishedBy: by,
    reason: null,
    appliesToMembers: false,
  });
  return added ? number : null;
}
