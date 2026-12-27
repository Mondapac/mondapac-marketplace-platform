import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  AreaWaitingEntry,
  AreaWaitingEntryId,
  AreaWaitingOver,
  AreaWaitingStore,
  NewAreaWaitingEntry,
} from '../ports/area-waiting';

interface Row extends NewAreaWaitingEntry {
  readonly marketId: string;
  readonly confirmedAt: Temporal.Instant | null;
  readonly mailAttempts: number;
  readonly nextMailAt: Temporal.Instant | null;
}

const ms = (instant: Temporal.Instant) => instant.epochMilliseconds;
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

/** The waiting list in memory. PostgreSQL is covered by test/db/sellers-area-waiting.db-spec.ts. */
export class InMemoryAreaWaitingStore implements AreaWaitingStore {
  rows: readonly Row[] = [];
  /** The next confirmations meet another one of the same address. */
  races = 0;
  /** Every use fails. */
  down = false;

  snapshot() {
    const { rows } = this;
    return () => void (this.rows = rows);
  }

  add(market: MarketContext, entry: NewAreaWaitingEntry) {
    const { marketId } = market;
    return this.#answer(() => {
      this.rows = [
        ...this.rows,
        { ...entry, marketId, confirmedAt: null, mailAttempts: 0, nextMailAt: null },
      ];
    });
  }
  find(market: MarketContext, id: AreaWaitingEntryId): Promise<AreaWaitingEntry | null> {
    return this.#answer(() => this.#of(market).find((row) => row.id === id) ?? null);
  }
  emailOf(market: MarketContext, id: AreaWaitingEntryId) {
    return this.#answer(() => this.#of(market).find((row) => row.id === id)?.email ?? null);
  }
  confirm(
    market: MarketContext,
    entry: AreaWaitingEntry,
    { now, madeAfter }: { readonly now: Temporal.Instant; readonly madeAfter: Temporal.Instant },
  ) {
    return this.#answer(() => {
      const older = this.#of(market).filter(
        ({ id, emailIndex, confirmedAt }) =>
          id !== entry.id && confirmedAt !== null && same(emailIndex, entry.emailIndex),
      );
      this.rows = this.rows.filter((row) => !older.includes(row));
      if (this.races > 0) {
        this.races -= 1;
        return 'raced' as const;
      }
      const row = this.#of(market).find(({ id }) => id === entry.id);
      if (row === undefined || row.confirmedAt !== null || ms(row.createdAt) <= ms(madeAfter))
        return 'gone' as const;
      this.#set(row, { confirmedAt: now });
      return 'confirmed' as const;
    });
  }
  remove(market: MarketContext, id: AreaWaitingEntryId) {
    return this.#answer(() => this.#drop(this.#of(market).filter((row) => row.id === id)) === 1);
  }

  countOver(market: MarketContext, over: AreaWaitingOver, limit: number) {
    return this.#answer(() => this.#over(market, over, limit).length);
  }
  removeOver(market: MarketContext, over: AreaWaitingOver, limit: number) {
    return this.#answer(() => this.#drop(this.#over(market, over, limit)));
  }

  waitingByPostcode(market: MarketContext): Promise<ReadonlyMap<string, number>> {
    return this.#answer(() => {
      const counts = new Map<string, number>();
      for (const { postcode, confirmedAt } of this.#of(market))
        if (confirmedAt !== null) counts.set(postcode, (counts.get(postcode) ?? 0) + 1);
      return counts;
    });
  }
  dueForMail(
    market: MarketContext,
    postcodes: readonly string[],
    now: Temporal.Instant,
    limit: number,
  ) {
    return this.#answer(() =>
      this.#of(market)
        .filter(
          ({ postcode, confirmedAt, nextMailAt }) =>
            confirmedAt !== null &&
            postcodes.includes(postcode) &&
            (nextMailAt === null || ms(nextMailAt) <= ms(now)),
        )
        .slice(0, limit)
        .map(({ id, mailAttempts }) => ({ id, mailAttempts })),
    );
  }
  claimMail(
    market: MarketContext,
    entry: { readonly id: AreaWaitingEntryId; readonly mailAttempts: number },
    nextMailAt: Temporal.Instant,
  ) {
    return this.#answer(() => {
      const row = this.#of(market).find(
        ({ id, mailAttempts }) => id === entry.id && mailAttempts === entry.mailAttempts,
      );
      if (row === undefined) return false;
      this.#set(row, { mailAttempts: entry.mailAttempts + 1, nextMailAt });
      return true;
    });
  }

  #answer<T>(work: () => T): Promise<T> {
    return this.down ? Promise.reject(new Error('store down')) : Promise.resolve(work());
  }
  #of({ marketId }: MarketContext): readonly Row[] {
    return this.rows.filter((row) => row.marketId === marketId);
  }
  #over(market: MarketContext, over: AreaWaitingOver, limit: number): readonly Row[] {
    return this.#of(market)
      .filter(({ createdAt, confirmedAt }) =>
        'unconfirmedBefore' in over
          ? confirmedAt === null && ms(createdAt) <= ms(over.unconfirmedBefore)
          : confirmedAt !== null && ms(confirmedAt) < ms(over.confirmedBefore),
      )
      .slice(0, limit);
  }
  #drop(gone: readonly Row[]): number {
    this.rows = this.rows.filter((row) => !gone.includes(row));
    return gone.length;
  }
  #set(row: Row, change: Partial<Row>): void {
    this.rows = this.rows.map((other) => (other === row ? { ...row, ...change } : other));
  }
}
