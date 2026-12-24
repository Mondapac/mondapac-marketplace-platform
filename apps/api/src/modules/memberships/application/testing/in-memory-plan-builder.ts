import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PlanOffer } from '../../domain/version-content';
import type {
  DraftRecord,
  LivePlan,
  LiveVersion,
  NewPublishedVersion,
  PagePlan,
  PlanBuilderRepository,
  PlanDetail,
  PlanRecord,
  ProgramRecord,
} from '../ports/plan-builder.repository';

type InMarket<T> = T & { readonly marketId: string };

/** {@link PlanBuilderRepository} in memory, keyed by Market, for the use-case tests. */
export class InMemoryPlanBuilder implements PlanBuilderRepository {
  readonly programs: InMarket<ProgramRecord>[] = [];
  readonly plans: InMarket<PlanRecord>[] = [];
  readonly versions: InMarket<NewPublishedVersion>[] = [];
  readonly drafts: InMarket<DraftRecord>[] = [];
  /** The offers of published versions, by version id. */
  readonly offers = new Map<string, readonly PlanOffer[]>();

  private live(planId: Id<'MembershipPlan'>): LiveVersion | null {
    const version = this.versions
      .filter((v) => v.planId === planId)
      .sort((a, b) => b.number - a.number)[0];
    return version === undefined ? null : this.publishedOf(version);
  }

  private publishedOf(version: NewPublishedVersion): LiveVersion {
    return {
      ...version,
      benefits: version.content.benefits,
      offers: this.offers.get(version.id) ?? [],
    };
  }

  publishedVersions(market: MarketContext, ids: readonly Id<'MembershipPlanVersion'>[]) {
    return Promise.resolve(
      this.versions
        .filter((v) => v.marketId === market.marketId && ids.includes(v.id))
        .map((v) => this.publishedOf(v)),
    );
  }

  allLivePlans(market: MarketContext, programKey: string): Promise<readonly LivePlan[]> {
    const program = this.programsOf(market).find((p) => p.key === programKey);
    return Promise.resolve(
      this.plans
        .filter((plan) => plan.marketId === market.marketId && plan.programId === program?.id)
        .sort((a, b) => a.rank - b.rank)
        .flatMap((plan) => {
          const version = this.live(plan.id);
          return version === null
            ? []
            : [{ id: plan.id, key: plan.key, isDefault: plan.isDefault, version }];
        }),
    );
  }

  private programsOf(market: MarketContext) {
    return this.programs.filter((p) => p.marketId === market.marketId);
  }

  listPrograms(market: MarketContext, limit: number) {
    return Promise.resolve(this.programsOf(market).slice(0, limit));
  }

  program(market: MarketContext, id: Id<'MembershipProgram'>) {
    return Promise.resolve(this.programsOf(market).find((p) => p.id === id) ?? null);
  }

  plansOf(
    market: MarketContext,
    programIds: readonly Id<'MembershipProgram'>[],
  ): Promise<readonly PlanDetail[]> {
    return Promise.resolve(
      this.plans
        .filter((plan) => plan.marketId === market.marketId && programIds.includes(plan.programId))
        .sort((a, b) => a.rank - b.rank)
        .map((plan) => ({
          ...plan,
          live: this.live(plan.id),
          draft: this.drafts.find((draft) => draft.planId === plan.id) ?? null,
        })),
    );
  }

  async plan(market: MarketContext, id: Id<'MembershipPlan'>): Promise<PlanDetail | null> {
    const row = this.plans.find((plan) => plan.marketId === market.marketId && plan.id === id);
    if (row === undefined) return null;
    return (await this.plansOf(market, [row.programId])).find((plan) => plan.id === id) ?? null;
  }

  addDraft(market: MarketContext, draft: DraftRecord) {
    const taken = this.drafts.some((other) => other.planId === draft.planId);
    if (!taken) this.drafts.push({ ...draft, marketId: market.marketId });
    return Promise.resolve(!taken);
  }

  saveDraft(market: MarketContext, draft: DraftRecord, expected: number) {
    const index = this.drafts.findIndex(
      (other) =>
        other.marketId === market.marketId && other.id === draft.id && other.revision === expected,
    );
    if (index === -1) return Promise.resolve(false);
    this.drafts[index] = { ...draft, marketId: market.marketId };
    return Promise.resolve(true);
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
          const live = this.live(plan.id);
          const draft = this.drafts.find((other) => other.planId === plan.id);
          return {
            id: plan.id,
            programId: plan.programId,
            key: plan.key,
            isDefault: plan.isDefault,
            live: live && { content: live.content, offers: live.offers },
            draft:
              drafts && draft !== undefined
                ? { content: draft.content, offers: draft.offers }
                : null,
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
