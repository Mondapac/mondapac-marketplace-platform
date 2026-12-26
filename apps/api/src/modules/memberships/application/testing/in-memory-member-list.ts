import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { MemberListFilter, MemberSort } from '../../domain/member-list';
import type { ProgramAudience } from '../../domain/programs';
import type { MemberMovesRepository, MoveItem, MoveRecord } from '../ports/member-moves.repository';
import type { MemberListReader, PlanCount } from '../ports/member-list.reader';
import type { MemberKey, MemberRecord } from '../ports/members.repository';
import type { InMemoryMembers } from './in-memory-members';

const compare = (a: Temporal.Instant, b: Temporal.Instant): number =>
  Temporal.Instant.compare(a, b);

/** {@link MemberListReader} over {@link InMemoryMembers}, for the use-case and HTTP tests. */
export class InMemoryMemberList implements MemberListReader {
  constructor(
    private readonly store: () => InMemoryMembers,
    private readonly audienceOf: (programId: string) => ProgramAudience | undefined,
  ) {}

  private matching(market: MarketContext, filter: MemberListFilter) {
    const until = (row: MemberRecord) => row.plan?.until ?? null;
    return this.store().members.filter(
      (row) =>
        row.marketId === market.marketId &&
        (filter.audience === null || this.audienceOf(row.programId) === filter.audience) &&
        (filter.programId === null || row.programId === filter.programId) &&
        (filter.planId === null || row.plan?.id === filter.planId) &&
        (filter.source === null || (row.plan?.kind ?? 'none') === filter.source) &&
        (filter.paused === null || (row.pause !== null) === filter.paused) &&
        (filter.untilFrom === null ||
          (until(row) !== null && compare(until(row)!, filter.untilFrom) >= 0)) &&
        (filter.untilTo === null ||
          (until(row) !== null && compare(until(row)!, filter.untilTo) < 0)) &&
        (filter.minSpend === null ||
          (row.activity !== null && row.activity.spendMinor >= filter.minSpend)) &&
        (filter.maxSpend === null ||
          (row.activity !== null && row.activity.spendMinor <= filter.maxSpend)) &&
        (filter.minOrders === null ||
          (row.activity !== null && row.activity.orders >= filter.minOrders)) &&
        (filter.memberIds === null || filter.memberIds.includes(row.memberId)),
    );
  }

  page(
    market: MarketContext,
    filter: MemberListFilter,
    sort: MemberSort,
    window: { readonly offset: number; readonly limit: number },
  ) {
    const valueOf = (row: MemberRecord): number | null => {
      if (sort.key === 'since') return row.plan?.since.epochMilliseconds ?? null;
      if (sort.key === 'until') return row.plan?.until?.epochMilliseconds ?? null;
      if (row.activity === null) return null;
      return sort.key === 'spend' ? Number(row.activity.spendMinor) : row.activity.orders;
    };
    const sign = sort.direction === 'asc' ? 1 : -1;
    const rows = this.matching(market, filter).sort((a, b) => {
      const [x, y] = [valueOf(a), valueOf(b)];
      if (x !== y) return x === null ? 1 : y === null ? -1 : (x - y) * sign;
      return a.memberId < b.memberId ? -1 : 1;
    });
    return Promise.resolve(rows.slice(window.offset, window.offset + window.limit));
  }

  count(market: MarketContext, filter: MemberListFilter) {
    return Promise.resolve(this.matching(market, filter).length);
  }

  byKeys(market: MarketContext, keys: readonly MemberKey[]) {
    return Promise.resolve(
      this.store().members.filter(
        (row) =>
          row.marketId === market.marketId &&
          keys.some((key) => key.memberId === row.memberId && key.programId === row.programId),
      ),
    );
  }

  planCounts(market: MarketContext): Promise<readonly PlanCount[]> {
    const counts = new Map<string, PlanCount>();
    for (const { marketId, programId, plan } of this.store().members) {
      if (marketId !== market.marketId) continue;
      const [planId, kind] = [plan?.id ?? null, plan?.kind ?? null];
      const key = [programId, planId, kind].join('|');
      const members = (counts.get(key)?.members ?? 0) + 1;
      counts.set(key, { programId, planId, kind, members });
    }
    return Promise.resolve([...counts.values()]);
  }

  onPlans(market: MarketContext, memberIds: readonly string[]) {
    const counts = new Map<string, number>();
    for (const { marketId, memberId, plan, pause } of this.store().members) {
      if (marketId !== market.marketId || plan === null || pause !== null) continue;
      if (memberIds.includes(memberId)) counts.set(plan.id, (counts.get(plan.id) ?? 0) + 1);
    }
    return Promise.resolve(counts);
  }
}

/** {@link MemberMovesRepository} in memory, keyed by Market. */
export class InMemoryMemberMoves implements MemberMovesRepository {
  readonly moves = new Map<string, MoveRecord>();
  readonly moveItems = new Map<string, readonly MoveItem[]>();
  readonly days = new Map<string, number>();

  private key = (market: MarketContext, ...rest: readonly { toString(): string }[]) =>
    [market.marketId, ...rest].join('|');

  usedOn(market: MarketContext, admin: Id<'Account'>, day: Temporal.PlainDate) {
    return Promise.resolve(this.days.get(this.key(market, admin, day)) ?? 0);
  }
  async take(
    market: MarketContext,
    admin: Id<'Account'>,
    day: Temporal.PlainDate,
    members: number,
    limit: number,
  ) {
    const next = (await this.usedOn(market, admin, day)) + members;
    if (next > limit) return false;
    this.days.set(this.key(market, admin, day), next);
    return true;
  }
  add(market: MarketContext, move: MoveRecord, items: readonly MoveItem[]) {
    this.moves.set(this.key(market, move.id), move);
    this.moveItems.set(this.key(market, move.id), items);
    return Promise.resolve();
  }
  find(market: MarketContext, id: Id<'MembershipMove'>) {
    return Promise.resolve(this.moves.get(this.key(market, id)) ?? null);
  }
  items(market: MarketContext, id: Id<'MembershipMove'>) {
    return Promise.resolve(this.moveItems.get(this.key(market, id)) ?? []);
  }
  recent(market: MarketContext, limit: number) {
    return Promise.resolve(
      [...this.moves]
        .filter(([key]) => key.startsWith(`${market.marketId}|`))
        .map(([, move]) => move)
        .reverse()
        .slice(0, limit),
    );
  }
  markUndone(
    market: MarketContext,
    id: Id<'MembershipMove'>,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ) {
    const key = this.key(market, id);
    const move = this.moves.get(key);
    if (move === undefined || move.undone !== null) return Promise.resolve(false);
    this.moves.set(key, { ...move, undone: { at, by } });
    return Promise.resolve(true);
  }
}
