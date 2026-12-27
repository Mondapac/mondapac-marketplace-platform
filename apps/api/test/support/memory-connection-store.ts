import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  ConnectionChange,
  ConnectionCheckRecord,
  ConnectionFirstEvent,
  ConnectionHistoryRecord,
  ConnectionRecord,
  ConnectionStore,
  ConnectionValueRecord,
} from '../../src/platform/connections/connection-store';

/** The five connection tables in memory, with the rules of the real store (ADR-0080). */
export class MemoryConnectionStore implements ConnectionStore {
  readonly records = new Map<string, ConnectionRecord>();
  readonly sets = new Map<string, ConnectionValueRecord & { readonly marketId: string }>();
  readonly changes: (ConnectionHistoryRecord & { marketId: string; service: string })[] = [];
  readonly kept = new Map<string, ConnectionCheckRecord & { readonly marketId: string }>();
  /** The services a unit locked, in order. */
  readonly locks: string[] = [];
  readonly events = new Map<string, ConnectionFirstEvent & { readonly marketId: string }>();
  down = false;

  /** Keeps the rows of now; the answer puts them back. */
  savepoint(): () => void {
    const [records, sets, changes] = [[...this.records], [...this.sets], [...this.changes]];
    const kept = [...this.kept];
    return () => {
      this.kept.clear();
      for (const [key, check] of kept) this.kept.set(key, check);
      this.records.clear();
      this.sets.clear();
      for (const [key, record] of records) this.records.set(key, record);
      for (const [key, set] of sets) this.sets.set(key, set);
      this.changes.splice(0, this.changes.length, ...changes);
    };
  }

  #up(): void {
    if (this.down) throw new Error('store down');
  }
  #patch(id: string, patch: Partial<ConnectionValueRecord>): void {
    this.sets.set(id, { ...this.sets.get(id)!, ...patch });
  }

  async list(market: MarketContext): Promise<readonly ConnectionRecord[]> {
    await Promise.resolve();
    this.#up();
    return [...this.records]
      .filter(([key]) => key.startsWith(`${market.marketId}|`))
      .map(([, record]) => record);
  }
  async find(market: MarketContext, service: string): Promise<ConnectionRecord | null> {
    await Promise.resolve();
    this.#up();
    return this.records.get(`${market.marketId}|${service}`) ?? null;
  }
  async values(
    market: MarketContext,
    ids: readonly Id<'ServiceConnectionValue'>[],
  ): Promise<readonly ConnectionValueRecord[]> {
    await Promise.resolve();
    this.#up();
    return ids.flatMap((id) => {
      const row = this.sets.get(id);
      return row?.marketId === market.marketId ? [row] : [];
    });
  }
  async lock(market: MarketContext, service: string): Promise<void> {
    await Promise.resolve();
    this.locks.push(`${market.marketId}|${service}`);
    this.#up();
  }
  async addDraft(market: MarketContext, draft: ConnectionValueRecord): Promise<void> {
    await Promise.resolve();
    for (const row of this.sets.values()) {
      if (
        row.marketId === market.marketId &&
        row.service === draft.service &&
        row.appliedAt === null
      ) {
        this.#patch(row.id, { sealed: null });
      }
    }
    this.sets.set(draft.id, { ...draft, marketId: market.marketId });
  }
  async apply(
    market: MarketContext,
    { record, previousExpiresAt }: ConnectionChange,
  ): Promise<boolean> {
    await Promise.resolve();
    const key = `${market.marketId}|${record.service}`;
    if ((this.records.get(key)?.version ?? 0) !== record.version - 1) return false;
    const wanted = record.currentValueId;
    if (wanted !== null && (this.sets.get(wanted)?.sealed ?? null) === null) return false;
    this.records.set(key, record);
    const { currentValueId: current, previousValueId: previous } = record;
    for (const row of this.sets.values()) {
      if (row.marketId !== market.marketId || row.service !== record.service) continue;
      if (row.id === current) {
        this.#patch(row.id, { appliedAt: row.appliedAt ?? record.updatedAt, expiresAt: null });
      } else if (row.id === previous) this.#patch(row.id, { expiresAt: previousExpiresAt });
      else this.#patch(row.id, { sealed: null });
    }
    this.changes.unshift({
      marketId: market.marketId,
      service: record.service,
      version: record.version,
      action: record.lastAction,
      hints: current === null ? null : this.sets.get(current)!.hints,
      changedAt: record.updatedAt,
      changedBy: record.updatedBy,
    });
    return true;
  }
  async eraseExpired(market: MarketContext, now: Temporal.Instant): Promise<number> {
    await Promise.resolve();
    let count = 0;
    for (const row of this.sets.values()) {
      if (row.marketId !== market.marketId || row.sealed === null || row.expiresAt === null)
        continue;
      if (row.expiresAt.epochMilliseconds > now.epochMilliseconds) continue;
      this.#patch(row.id, { sealed: null });
      count += 1;
    }
    return count;
  }
  async history(
    market: MarketContext,
    service: string,
    limit: number,
  ): Promise<readonly ConnectionHistoryRecord[]> {
    await Promise.resolve();
    return this.changes
      .filter((row) => row.marketId === market.marketId && row.service === service)
      .slice(0, limit)
      .map(({ version, action, hints, changedAt, changedBy }) => ({
        version,
        action,
        hints,
        changedAt,
        changedBy,
      }));
  }
  async checks(
    market: MarketContext,
    valueIds: readonly Id<'ServiceConnectionValue'>[],
  ): Promise<readonly ConnectionCheckRecord[]> {
    await Promise.resolve();
    this.#up();
    return [...this.kept.values()].filter(
      ({ marketId, valueId }) =>
        marketId === market.marketId && (valueId === null || valueIds.includes(valueId)),
    );
  }
  async saveCheck(
    market: MarketContext,
    _id: Id<'ServiceConnectionCheck'>,
    check: ConnectionCheckRecord,
  ): Promise<void> {
    await Promise.resolve();
    this.kept.set(`${market.marketId}|${check.service}|${check.valueId ?? 'server'}`, {
      ...check,
      marketId: market.marketId,
    });
  }
  async firstEvents(
    market: MarketContext,
    valueIds: readonly Id<'ServiceConnectionValue'>[],
  ): Promise<readonly ConnectionFirstEvent[]> {
    await Promise.resolve();
    this.#up();
    return [...this.events.values()].filter(
      ({ marketId, valueId }) =>
        marketId === market.marketId && (valueId === null || valueIds.includes(valueId)),
    );
  }
  async saveFirstEvent(
    market: MarketContext,
    _id: Id<'ServiceConnectionEvent'>,
    event: ConnectionFirstEvent,
  ): Promise<void> {
    await Promise.resolve();
    this.#up();
    const key = [market.marketId, event.service, event.field, event.valueId ?? 'server'].join('|');
    if (!this.events.has(key)) this.events.set(key, { ...event, marketId: market.marketId });
  }
}
