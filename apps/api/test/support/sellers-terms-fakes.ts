import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  TermsAcceptancePolicy,
  TermsRequestRecord,
  TermsRequestRepository,
} from '../../src/modules/sellers/application/ports/terms-requests';
import type {
  TermsAcceptanceRule,
  TermsRequest,
} from '../../src/modules/sellers/domain/terms-request';

// In-memory stand-ins for the requests to accept the Seller terms (lawyer's answer 10). The PostgreSQL
// behaviour is covered by test/db/sellers-terms-requests.db-spec.ts.

/** The rule in force, settable; `fails` makes the read throw. */
export class FakeTermsPolicy implements TermsAcceptancePolicy {
  reads = 0;
  fails = false;
  value: TermsAcceptanceRule = { whenNew: 'not-asked', acceptDays: 30, reminderDays: 7 };

  rule(): Promise<TermsAcceptanceRule> {
    this.reads += 1;
    return this.fails ? Promise.reject(new Error('rule failed')) : Promise.resolve(this.value);
  }
}

type Stored = TermsRequestRecord & { readonly marketId: string };

export class InMemoryTermsRequests implements TermsRequestRepository {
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

  latestOf(market: MarketContext, sellerId: Id<'Seller'>) {
    const own = this.rows.filter(
      (row) => row.marketId === market.marketId && row.sellerId === sellerId,
    );
    return Promise.resolve(own.at(-1) ?? null);
  }

  add(market: MarketContext, request: TermsRequest): Promise<boolean> {
    if (this.failing.has(request.sellerId)) return Promise.reject(new Error('write failed'));
    const open = this.rows.some(
      (row) => this.#isOpen(market, row) && row.sellerId === request.sellerId,
    );
    if (open) return Promise.resolve(false);
    this.rows.push({ ...request, marketId: market.marketId, acceptedAt: null, closedAt: null });
    return Promise.resolve(true);
  }

  change(market: MarketContext, next: TermsRequest): Promise<boolean> {
    return Promise.resolve(
      this.#write(market, (row) => row.id === next.id && row.version === next.version - 1, next) ===
        1,
    );
  }

  end(
    market: MarketContext,
    request: Pick<TermsRequest, 'id' | 'version'>,
    how: 'accepted' | 'closed',
    at: Temporal.Instant,
  ): Promise<boolean> {
    const ended = how === 'accepted' ? { acceptedAt: at } : { closedAt: at };
    const own = (row: Stored) => row.id === request.id && row.version === request.version;
    return Promise.resolve(
      this.#write(market, own, { ...ended, version: request.version + 1 }) === 1,
    );
  }

  acceptedUpTo(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    versionNo: number,
    at: Temporal.Instant,
  ): Promise<void> {
    this.#write(market, (row) => row.sellerId === sellerId && row.versionNo <= versionNo, {
      acceptedAt: at,
    });
    return Promise.resolve();
  }

  told(
    market: MarketContext,
    request: Pick<TermsRequest, 'id'>,
    at: Temporal.Instant,
  ): Promise<void> {
    this.#write(market, (row) => row.id === request.id && row.toldAt === null, { toldAt: at });
    return Promise.resolve();
  }

  closeOpen(market: MarketContext, _limit: number, at: Temporal.Instant): Promise<number> {
    return Promise.resolve(this.#write(market, () => true, { closedAt: at }));
  }

  #isOpen(market: MarketContext, row: Stored): boolean {
    return row.marketId === market.marketId && row.acceptedAt === null && row.closedAt === null;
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
