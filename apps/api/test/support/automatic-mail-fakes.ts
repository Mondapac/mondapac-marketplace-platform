import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  AutomaticMailKey,
  AutomaticMailRepository,
  AutomaticMailSwitch,
  StoredAutomaticMailTimes,
} from '../../src/modules/notifications/application/ports/automatic-mail.repository';
import type {
  AutomaticMail,
  AutomaticMailState,
  KeptAutomaticMail,
} from '../../src/modules/notifications/domain/automatic-mail';

interface Row extends KeptAutomaticMail {
  readonly marketId: string;
  readonly message: AutomaticMail;
  readonly accountId: Id<'Account'>;
}

const keyOf = (market: MarketContext, { message, accountId, occasion }: AutomaticMailKey) =>
  `${market.marketId}|${message}|${accountId}|${occasion}`;

/** The automatic emails and their switches in memory, as the tables keep them. */
export class MemoryAutomaticMails implements AutomaticMailRepository {
  readonly rows = new Map<string, Row>();
  readonly on = new Set<AutomaticMail>();

  readonly changes = new Map<string, AutomaticMailSwitch>();

  switchedOn() {
    return Promise.resolve(new Set(this.on));
  }
  switches(market: MarketContext) {
    const mine = [...this.changes].filter(([key]) => key.startsWith(`${market.marketId}|`));
    return Promise.resolve(
      new Map(mine.map(([key, kept]) => [key.split('|')[1] as AutomaticMail, kept])),
    );
  }
  writeSwitch(market: MarketContext, message: AutomaticMail, next: AutomaticMailSwitch) {
    const key = `${market.marketId}|${message}`;
    if ((this.changes.get(key)?.version ?? 0) !== next.version - 1) return Promise.resolve(false);
    this.changes.set(key, next);
    return Promise.resolve(true);
  }
  /** Every change of the times, by Market and message, oldest first. */
  readonly timesOf = new Map<string, StoredAutomaticMailTimes[]>();
  times(market: MarketContext) {
    const mine = [...this.timesOf].filter(([key]) => key.startsWith(`${market.marketId}|`));
    return Promise.resolve(
      new Map(mine.map(([key, all]) => [key.split('|')[1] as AutomaticMail, all.at(-1)!])),
    );
  }
  appendTimes(market: MarketContext, message: AutomaticMail, next: StoredAutomaticMailTimes) {
    const key = `${market.marketId}|${message}`;
    const known = this.timesOf.get(key) ?? [];
    if (known.length !== next.version - 1) return Promise.resolve(false);
    this.timesOf.set(key, [...known, next]);
    return Promise.resolve(true);
  }
  countsSince(market: MarketContext, since: Temporal.Instant) {
    const counts = new Map<AutomaticMail, Partial<Record<AutomaticMailState, number>>>();
    for (const { marketId, message, state, takenAt } of this.rows.values()) {
      if (marketId !== market.marketId || Temporal.Instant.compare(takenAt, since) < 0) continue;
      const known = counts.get(message) ?? {};
      counts.set(message, { ...known, [state]: (known[state] ?? 0) + 1 });
    }
    return Promise.resolve(counts);
  }
  keptOf(market: MarketContext, message: AutomaticMail, accountIds: readonly Id<'Account'>[]) {
    const kept = new Map<Id<'Account'>, Row[]>();
    for (const row of this.rows.values()) {
      if (row.marketId !== market.marketId || row.message !== message) continue;
      if (accountIds.includes(row.accountId)) {
        kept.set(row.accountId, [...(kept.get(row.accountId) ?? []), row]);
      }
    }
    return Promise.resolve(kept);
  }
  insert(
    market: MarketContext,
    key: AutomaticMailKey,
    state: AutomaticMailState,
    takenAt: Temporal.Instant,
  ) {
    const k = keyOf(market, key);
    if (this.rows.has(k)) return Promise.resolve(false);
    this.rows.set(k, { ...key, marketId: market.marketId, state, takenAt });
    return Promise.resolve(true);
  }
  retry(market: MarketContext, key: AutomaticMailKey, takenAt: Temporal.Instant) {
    const row = this.rows.get(keyOf(market, key));
    if (row?.state !== 'weekly-limit') return Promise.resolve(false);
    this.rows.set(keyOf(market, key), { ...row, state: 'taken', takenAt });
    return Promise.resolve(true);
  }
  settle(market: MarketContext, key: AutomaticMailKey, state: AutomaticMailState) {
    const row = this.rows.get(keyOf(market, key));
    if (row?.state === 'taken') this.rows.set(keyOf(market, key), { ...row, state });
    return Promise.resolve();
  }
  release(market: MarketContext, key: AutomaticMailKey) {
    if (this.rows.get(keyOf(market, key))?.state === 'taken') this.rows.delete(keyOf(market, key));
    return Promise.resolve();
  }
  purgeTakenBefore(market: MarketContext, cutoff: Temporal.Instant, limit: number) {
    const old = [...this.rows]
      .filter(([, row]) => row.marketId === market.marketId)
      .filter(([, row]) => Temporal.Instant.compare(row.takenAt, cutoff) < 0)
      .slice(0, limit);
    for (const [k] of old) this.rows.delete(k);
    return Promise.resolve(old.length);
  }
}
