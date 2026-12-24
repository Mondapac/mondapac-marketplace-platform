import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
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
  PublishFacts,
  StoredVersion,
} from '../ports/plan-builder.repository';

type InMarket<T> = T & { readonly marketId: string };

/** {@link PlanBuilderRepository} in memory, keyed by Market, for the use-case tests. */
export class InMemoryPlanBuilder implements PlanBuilderRepository {
  readonly programs: InMarket<ProgramRecord>[] = [];
  readonly plans: InMarket<PlanRecord>[] = [];
  readonly versions: InMarket<NewPublishedVersion>[] = [];
  readonly drafts: InMarket<DraftRecord>[] = [];
  /** Frozen for a schedule. */
  readonly scheduled: InMarket<DraftRecord>[] = [];
  readonly discarded: InMarket<DraftRecord>[] = [];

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

  versionsOf(market: MarketContext, planId: Id<'MembershipPlan'>, limit: number) {
    return Promise.resolve(
      this.versions
        .filter((v) => v.marketId === market.marketId && v.planId === planId)
        .sort((a, b) => b.number - a.number)
        .slice(0, limit)
        .map(({ id, number, publishedAt, publishedBy, reason, appliesToMembers }) => ({
          id,
          number,
          publishedAt,
          publishedBy,
          reason,
          appliesToMembers,
        })),
    );
  }

  version(market: MarketContext, id: Id<'MembershipPlanVersion'>): Promise<StoredVersion | null> {
    const is = (row: { readonly marketId: string; readonly id: string }) =>
      row.marketId === market.marketId && row.id === id;
    const published = this.versions.find(is);
    if (published !== undefined) return Promise.resolve({ ...published, state: 'published' });
    const draft = this.drafts.find(is);
    if (draft !== undefined) return Promise.resolve({ ...draft, state: 'draft', number: null });
    const waiting = this.scheduled.find(is);
    return Promise.resolve(
      waiting === undefined ? null : { ...waiting, state: 'scheduled', number: null },
    );
  }

  publishedNumber(market: MarketContext, planId: Id<'MembershipPlan'>, number: number) {
    const version = this.versions.find(
      (v) => v.marketId === market.marketId && v.planId === planId && v.number === number,
    );
    return Promise.resolve(version === undefined ? null : this.publishedOf(version));
  }

  versionsForMembers(market: MarketContext, planIds: readonly Id<'MembershipPlan'>[]) {
    const found = new Map<Id<'MembershipPlan'>, LiveVersion>();
    for (const version of [...this.versions].sort((a, b) => a.number - b.number)) {
      if (
        version.marketId === market.marketId &&
        planIds.includes(version.planId) &&
        version.appliesToMembers
      ) {
        found.set(version.planId, this.publishedOf(version));
      }
    }
    return Promise.resolve(found);
  }

  async publishVersion(
    market: MarketContext,
    { id, state, revision }: Parameters<PlanBuilderRepository['publishVersion']>[1],
    { number, publishedAt, publishedBy, reason, appliesToMembers }: PublishFacts,
  ) {
    const taken = this.take(state === 'draft' ? this.drafts : this.scheduled, market, id, revision);
    if (taken === null) return false;
    const { planId, content, offers } = taken;
    return this.addPublishedVersion(market, {
      id,
      planId,
      content,
      offers,
      number,
      publishedAt,
      publishedBy,
      reason,
      appliesToMembers,
    });
  }

  freezeDraft(market: MarketContext, id: Id<'MembershipPlanVersion'>, revision: number) {
    const taken = this.take(this.drafts, market, id, revision);
    if (taken !== null) this.scheduled.push(taken);
    return Promise.resolve(taken !== null);
  }

  releaseVersion(
    market: MarketContext,
    id: Id<'MembershipPlanVersion'>,
    to: 'draft' | 'discarded',
  ) {
    const taken = this.take(this.scheduled, market, id, null);
    if (taken === null) return Promise.reject(new Error('not scheduled'));
    (to === 'draft' ? this.drafts : this.discarded).push(taken);
    return Promise.resolve();
  }

  private take(
    rows: InMarket<DraftRecord>[],
    market: MarketContext,
    id: Id<'MembershipPlanVersion'>,
    revision: number | null,
  ): InMarket<DraftRecord> | null {
    const index = rows.findIndex(
      (row) =>
        row.marketId === market.marketId &&
        row.id === id &&
        (revision === null || row.revision === revision),
    );
    return index === -1 ? null : rows.splice(index, 1)[0]!;
  }

  setProgramStatus(
    market: MarketContext,
    program: Pick<ProgramRecord, 'id' | 'status' | 'version'>,
    _by: Id<'Account'>,
    _at: Temporal.Instant,
    expected: number,
  ) {
    const index = this.programs.findIndex(
      (row) =>
        row.marketId === market.marketId && row.id === program.id && row.version === expected,
    );
    if (index === -1) return Promise.resolve(false);
    const { status, version } = program;
    this.programs[index] = { ...this.programs[index]!, status, version };
    return Promise.resolve(true);
  }
}
