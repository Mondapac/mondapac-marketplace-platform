import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { EndReason } from '../../domain/evaluation/decide-membership';
import type {
  MemberId,
  MemberKey,
  MemberRecord,
  MembersRepository,
  MemberState,
  PlanChangeRecord,
  SourceRecord,
} from '../ports/members.repository';

type InMarket<T> = T & { readonly marketId: string };
type StoredSource = InMarket<SourceRecord> & {
  readonly ended: { readonly at: Temporal.Instant; readonly reason: EndReason } | null;
};

const is =
  (market: MarketContext, key: MemberKey) =>
  (row: MemberKey & { readonly marketId: string }): boolean =>
    row.marketId === market.marketId &&
    row.memberId === key.memberId &&
    row.programId === key.programId;

/** {@link MembersRepository} in memory, keyed by Market, for the use-case tests. */
export class InMemoryMembers implements MembersRepository {
  members: InMarket<MemberRecord>[] = [];
  sources: StoredSource[] = [];
  changes: InMarket<PlanChangeRecord>[] = [];
  /** Runs before each save: a test puts another writer there. */
  beforeSave: (() => void | Promise<void>) | null = null;
  /** Set to make every read throw (an unreadable store). */
  broken = false;
  /** Whether a program is on, for `due`. */
  isOn: (programId: Id<'MembershipProgram'>) => boolean = () => true;

  async states(
    market: MarketContext,
    programId: Id<'MembershipProgram'>,
    memberIds: readonly MemberId[],
  ) {
    const states: MemberState[] = [];
    for (const memberId of memberIds)
      states.push(await this.state(market, { programId, memberId }));
    return states;
  }

  sourcesBegunBy(market: MarketContext, key: MemberKey, at: Temporal.Instant) {
    return Promise.resolve(
      this.sources
        .filter(is(market, key))
        .filter((row) => Temporal.Instant.compare(row.startsAt, at) <= 0)
        .map((row) => ({ ...row, endedAt: row.ended?.at ?? null })),
    );
  }

  sourcesById(market: MarketContext, ids: readonly Id<'MembershipSource'>[]) {
    return Promise.resolve(
      this.sources.filter((row) => row.marketId === market.marketId && ids.includes(row.id)),
    );
  }

  sourceOfRedemption(market: MarketContext, redemptionId: Id<'LoyaltyRedemption'>) {
    return Promise.resolve(
      this.sources.find(
        (row) => row.marketId === market.marketId && row.points?.redemptionId === redemptionId,
      ) ?? null,
    );
  }

  changesOf(market: MarketContext, memberId: MemberId, limit: number) {
    return Promise.resolve(
      this.changes
        .filter((row) => row.marketId === market.marketId && row.memberId === memberId)
        .reverse()
        .slice(0, limit),
    );
  }

  state(market: MarketContext, key: MemberKey): Promise<MemberState> {
    if (this.broken) return Promise.reject(new Error('store down'));
    return Promise.resolve({
      memberId: key.memberId,
      member: this.members.find(is(market, key)) ?? null,
      sources: this.sources
        .filter(is(market, key))
        .filter((source) => source.ended === null)
        .sort((a, b) => Temporal.Instant.compare(a.startsAt, b.startsAt)),
    });
  }

  async save(market: MarketContext, record: MemberRecord, expected: number | null) {
    const hook = this.beforeSave;
    this.beforeSave = null;
    await hook?.();
    const index = this.members.findIndex(is(market, record));
    const stored = this.members[index];
    if ((stored?.version ?? null) !== expected) return false;
    const next = { ...record, marketId: market.marketId };
    if (index === -1) this.members.push(next);
    else this.members[index] = next;
    return true;
  }

  addSource(market: MarketContext, record: SourceRecord): Promise<void> {
    this.sources.push({ ...record, marketId: market.marketId, ended: null });
    return Promise.resolve();
  }

  endSource(
    market: MarketContext,
    id: Id<'MembershipSource'>,
    at: Temporal.Instant,
    reason: EndReason,
  ) {
    const index = this.sources.findIndex(
      (row) => row.marketId === market.marketId && row.id === id && row.ended === null,
    );
    if (index === -1) return Promise.resolve(false);
    this.sources[index] = { ...this.sources[index]!, ended: { at, reason } };
    return Promise.resolve(true);
  }

  addChange(market: MarketContext, record: PlanChangeRecord): Promise<void> {
    this.changes.push({ ...record, marketId: market.marketId });
    return Promise.resolve();
  }

  lastChange(market: MarketContext, key: MemberKey): Promise<PlanChangeRecord | null> {
    return Promise.resolve(this.changes.filter(is(market, key)).at(-1) ?? null);
  }

  due(
    market: MarketContext,
    now: Temporal.Instant,
    staleBefore: Temporal.Instant,
    after: MemberKey | null,
    limit: number,
  ): Promise<readonly MemberKey[]> {
    const order = (key: MemberKey) => `${key.memberId}|${key.programId}`;
    return Promise.resolve(
      this.members
        .filter(
          (row) =>
            row.marketId === market.marketId &&
            ((row.reviewAt !== null && Temporal.Instant.compare(row.reviewAt, now) <= 0) ||
              (this.isOn(row.programId) &&
                Temporal.Instant.compare(row.evaluatedAt, staleBefore) < 0)) &&
            (after === null || order(row) > order(after)),
        )
        .sort((a, b) => (order(a) < order(b) ? -1 : 1))
        .slice(0, limit)
        .map(({ memberId, programId }) => ({ memberId, programId })),
    );
  }

  onPlan(market: MarketContext, planId: Id<'MembershipPlan'>) {
    const open = this.sources.filter(
      (row) => row.marketId === market.marketId && row.planId === planId && row.ended === null,
    );
    return Promise.resolve({
      members: this.members.filter(
        (row) => row.marketId === market.marketId && row.plan?.id === planId,
      ).length,
      versionIds: [...new Set(open.flatMap((row) => row.planVersionId ?? []))],
    });
  }

  removeAllOf(market: MarketContext, memberId: MemberId): Promise<number> {
    const size = () => this.members.length + this.sources.length + this.changes.length;
    const before = size();
    const others = (row: { readonly marketId: string; readonly memberId: MemberId }) =>
      row.marketId !== market.marketId || row.memberId !== memberId;
    this.members = this.members.filter(others);
    this.sources = this.sources.filter(others);
    this.changes = this.changes.filter(others);
    return Promise.resolve(before - size());
  }
}
