import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  LivePlan,
  NewPublishedVersion,
  PagePlan,
  PageVersion,
  PlanBuilderRepository,
  PlanRecord,
  ProgramRecord,
} from '../ports/plan-builder.repository';

type InMarket<T> = T & { readonly marketId: string };

/** {@link PlanBuilderRepository} in memory, keyed by Market, for the use-case tests. */
export class InMemoryPlanBuilder implements PlanBuilderRepository {
  readonly programs: InMarket<ProgramRecord>[] = [];
  readonly plans: InMarket<PlanRecord>[] = [];
  readonly versions: InMarket<NewPublishedVersion>[] = [];
  /** Version ids that have an offer. */
  readonly withOffers = new Set<string>();
  /** The open draft of a plan, and the offers of a published version, by id. */
  readonly drafts = new Map<string, PageVersion>();
  readonly offers = new Map<string, PageVersion['offers']>();

  allLivePlans(market: MarketContext, programKey: string): Promise<readonly LivePlan[]> {
    const program = this.programs.find(
      (p) => p.marketId === market.marketId && p.key === programKey,
    );
    return Promise.resolve(
      this.plans
        .filter((plan) => plan.marketId === market.marketId && plan.programId === program?.id)
        .sort((a, b) => a.rank - b.rank)
        .flatMap((plan) => {
          const version = this.versions
            .filter((v) => v.planId === plan.id)
            .sort((a, b) => b.number - a.number)[0];
          return version === undefined
            ? []
            : [
                {
                  id: plan.id,
                  key: plan.key,
                  isDefault: plan.isDefault,
                  version: {
                    ...version,
                    benefits: version.content.benefits,
                    hasOffers: this.withOffers.has(version.id),
                  },
                },
              ];
        }),
    );
  }

  async livePlans(market: MarketContext, programKey: string, planKey: string | null) {
    const plans = await this.allLivePlans(market, programKey);
    return plans.filter((plan) => plan.isDefault || plan.key === planKey);
  }

  programsForPages(market: MarketContext, programId?: Id<'MembershipProgram'>) {
    return Promise.resolve(
      this.programs.filter(
        (p) =>
          p.marketId === market.marketId &&
          p.status !== 'retired' &&
          (programId === undefined || p.id === programId),
      ),
    );
  }

  plansForPages(
    market: MarketContext,
    programIds: readonly Id<'MembershipProgram'>[],
    drafts: boolean,
  ): Promise<readonly PagePlan[]> {
    return Promise.resolve(
      this.plans
        .filter(
          (plan) =>
            plan.marketId === market.marketId &&
            programIds.includes(plan.programId) &&
            plan.retiredAt === null,
        )
        .sort((a, b) => a.rank - b.rank)
        .map((plan) => {
          const live = this.versions
            .filter((v) => v.planId === plan.id)
            .sort((a, b) => b.number - a.number)[0];
          return {
            id: plan.id,
            programId: plan.programId,
            key: plan.key,
            isDefault: plan.isDefault,
            live:
              live === undefined
                ? null
                : { content: live.content, offers: this.offers.get(live.id) ?? [] },
            draft: drafts ? (this.drafts.get(plan.id) ?? null) : null,
          };
        }),
    );
  }

  lockPlan(market: MarketContext, planId: Id<'MembershipPlan'>) {
    const index = this.plans.findIndex((p) => p.marketId === market.marketId && p.id === planId);
    if (index === -1) return Promise.resolve(false);
    this.plans[index] = { ...this.plans[index]!, version: this.plans[index]!.version + 1 };
    return Promise.resolve(true);
  }

  addProgram(market: MarketContext, record: ProgramRecord) {
    const taken = this.programs.some((p) => p.marketId === market.marketId && p.key === record.key);
    if (!taken) this.programs.push({ ...record, marketId: market.marketId });
    return Promise.resolve(!taken);
  }

  addPlan(market: MarketContext, record: PlanRecord) {
    const taken = this.plans.some(
      (p) =>
        p.marketId === market.marketId &&
        p.programId === record.programId &&
        (p.key === record.key || p.rank === record.rank),
    );
    if (!taken) this.plans.push({ ...record, marketId: market.marketId });
    return Promise.resolve(!taken);
  }

  addPublishedVersion(market: MarketContext, version: NewPublishedVersion) {
    const taken = this.versions.some(
      (v) => v.planId === version.planId && v.number === version.number,
    );
    if (!taken) this.versions.push({ ...version, marketId: market.marketId });
    return Promise.resolve(!taken);
  }
}
