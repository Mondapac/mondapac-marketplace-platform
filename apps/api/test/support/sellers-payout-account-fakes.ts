import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  PayoutAccountCaseRepository,
  PayoutAccountPolicy,
} from '../../src/modules/sellers/application/ports/payout-account-cases';
import type {
  PayoutAccountCase,
  PayoutAccountRule,
} from '../../src/modules/sellers/domain/payout-account-case';

// In-memory stand-ins for sellers without a payout account (lawyer's answer 8). The PostgreSQL behaviour
// is covered by test/db/sellers-payout-account-cases.db-spec.ts.

/** The rule in force, settable; `fails` makes the read throw. */
export class FakePayoutAccountPolicy implements PayoutAccountPolicy {
  reads = 0;
  fails = false;
  value: PayoutAccountRule = {
    whenMissing: 'nothing',
    stopDays: 30,
    reminderDays: 7,
    reviewDays: 60,
  };

  rule(): Promise<PayoutAccountRule> {
    this.reads += 1;
    return this.fails ? Promise.reject(new Error('rule failed')) : Promise.resolve(this.value);
  }
}

type Stored = PayoutAccountCase & {
  readonly marketId: string;
  readonly closedAt: Temporal.Instant | null;
};

export class InMemoryPayoutAccountCases implements PayoutAccountCaseRepository {
  rows: Stored[] = [];
  /** Sellers whose writes fail. */
  readonly failing = new Set<Id<'Seller'>>();

  snapshot(): () => void {
    const before = [...this.rows];
    return () => {
      this.rows = before;
    };
  }

  openOf(market: MarketContext, sellerIds: readonly Id<'Seller'>[]) {
    return Promise.resolve(
      new Map(
        this.rows
          .filter((row) => this.#isOpen(market, row) && sellerIds.includes(row.sellerId))
          .map((row) => [row.sellerId, row]),
      ),
    );
  }

  add(market: MarketContext, opened: PayoutAccountCase): Promise<boolean> {
    if (this.failing.has(opened.sellerId)) return Promise.reject(new Error('write failed'));
    const open = this.rows.some(
      (row) => this.#isOpen(market, row) && row.sellerId === opened.sellerId,
    );
    if (open) return Promise.resolve(false);
    this.rows.push({ ...opened, marketId: market.marketId, closedAt: null });
    return Promise.resolve(true);
  }

  change(market: MarketContext, next: PayoutAccountCase): Promise<boolean> {
    const own = (row: Stored) => row.id === next.id && row.version === next.version - 1;
    return Promise.resolve(this.#write(market, own, next) === 1);
  }

  close(
    market: MarketContext,
    open: Pick<PayoutAccountCase, 'id' | 'version'>,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const own = (row: Stored) => row.id === open.id && row.version === open.version;
    const ended = { closedAt: at, version: open.version + 1 };
    return Promise.resolve(this.#write(market, own, ended) === 1);
  }

  closeUntold(
    market: MarketContext,
    open: Pick<PayoutAccountCase, 'id' | 'version'>,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const told = this.rows.some((row) => row.id === open.id && row.toldAt !== null);
    return told ? Promise.resolve(false) : this.close(market, open, at);
  }

  told(
    market: MarketContext,
    open: Pick<PayoutAccountCase, 'id'>,
    at: Temporal.Instant,
  ): Promise<void> {
    this.#write(market, (row) => row.id === open.id && row.toldAt === null, { toldAt: at });
    return Promise.resolve();
  }

  closeOpen(market: MarketContext, _limit: number, at: Temporal.Instant): Promise<number> {
    return Promise.resolve(this.#write(market, () => true, { closedAt: at }));
  }

  #isOpen(market: MarketContext, row: Stored): boolean {
    return row.marketId === market.marketId && row.closedAt === null;
  }

  #write(market: MarketContext, which: (row: Stored) => boolean, change: Partial<Stored>): number {
    let count = 0;
    this.rows = this.rows.map((row) => {
      if (!this.#isOpen(market, row) || !which(row)) return row;
      count += 1;
      return { ...row, ...change };
    });
    return count;
  }
}
