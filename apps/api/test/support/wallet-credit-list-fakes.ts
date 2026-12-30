import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import type { AdminCreditRecord } from '../../src/modules/wallet/application/ports/admin-credit.repository';
import type { AdminCreditListReader } from '../../src/modules/wallet/application/ports/admin-credit-list.reader';
import type {
  CreditCustomerName,
  CreditPeople,
} from '../../src/modules/wallet/application/ports/credit-people';
import type { CreditInQuestion } from '../../src/modules/wallet/application/waiting-settlements-flow';
import {
  ADMIN_CREDIT_STATUSES,
  type AdminCreditStatus,
} from '../../src/modules/wallet/domain/admin-credit';
import type {
  CreditListCursor,
  CreditListFilter,
  CreditSort,
  CreditStanding,
  CreditSummary,
  CreditStatusCounts,
} from '../../src/modules/wallet/domain/admin-credit-list';

// In-memory stand-in for the admin Credit requests list (super list 24), with the filter, sort
// and cursor of the Prisma reader. `rowsOf` gives the Market's own requests.

function matches(r: AdminCreditRecord, filter: CreditListFilter): boolean {
  if (filter.statuses !== null && !filter.statuses.includes(r.status)) return false;
  if (filter.status !== null && r.status !== filter.status) return false;
  if (filter.reason !== null && r.reasonCode !== filter.reason) return false;
  if (filter.approvalReason !== null && r.approvalReason !== filter.approvalReason) return false;
  if (
    filter.requestOrCustomerId !== null &&
    r.id !== filter.requestOrCustomerId &&
    r.customerAccountId !== filter.requestOrCustomerId
  ) {
    return false;
  }
  if (filter.customerIds !== null && !filter.customerIds.includes(r.customerAccountId)) {
    return false;
  }
  if (filter.requestedBy !== null && r.requestedBy !== filter.requestedBy) return false;
  if (filter.from !== null && Temporal.Instant.compare(r.requestedAt, filter.from) < 0)
    return false;
  if (filter.to !== null && Temporal.Instant.compare(r.requestedAt, filter.to) >= 0) return false;
  if (filter.minAmount !== null && r.amountMinor < filter.minAmount) return false;
  if (filter.maxAmount !== null && r.amountMinor > filter.maxAmount) return false;
  return true;
}

function compare(a: AdminCreditRecord, b: AdminCreditRecord, sort: CreditSort): number {
  const sign = sort.direction === 'asc' ? 1 : -1;
  let order: number;
  switch (sort.key) {
    case 'amount':
      order = a.amountMinor < b.amountMinor ? -1 : a.amountMinor > b.amountMinor ? 1 : 0;
      break;
    case 'expires':
    case 'decided': {
      const field = sort.key === 'expires' ? 'expiresAt' : 'decidedAt';
      const x = a[field];
      const y = b[field];
      // No expiry or no decision yet sorts last either way.
      if ((x === null) !== (y === null)) return x === null ? 1 : -1;
      order = x === null || y === null ? 0 : Temporal.Instant.compare(x, y);
      break;
    }
    default:
      order = Temporal.Instant.compare(a.requestedAt, b.requestedAt);
  }
  if (order === 0) order = a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  return order * sign;
}

export class MemoryAdminCreditList implements AdminCreditListReader {
  /** Every read, so a test can see that nothing was read before a refusal. */
  reads = 0;
  /** What a test says of a credit, by request id; one it does not name is absent, as not given. */
  readonly standings = new Map<string, CreditStanding>();
  figures: CreditSummary = { owed: 0n, expiresSoon: 0n, waiting: 0n, waitingCount: 0 };
  /** The windows the figures were asked for. */
  readonly asked: { readonly now: Temporal.Instant; readonly soon: Temporal.Instant }[] = [];

  constructor(private readonly rowsOf: (market: MarketContext) => readonly AdminCreditRecord[]) {}

  #rows(market: MarketContext): AdminCreditRecord[] {
    this.reads += 1;
    return [...this.rowsOf(market)];
  }

  page(
    market: MarketContext,
    filter: CreditListFilter,
    sort: CreditSort,
    offset: number,
    limit: number,
    after: CreditListCursor | null = null,
  ) {
    const rows = this.#rows(market)
      .filter((r) => matches(r, filter))
      .filter(
        (r) =>
          after === null ||
          Temporal.Instant.compare(r.requestedAt, after.requestedAt) < 0 ||
          (Temporal.Instant.compare(r.requestedAt, after.requestedAt) === 0 && r.id < after.id),
      )
      .sort((a, b) => compare(a, b, sort));
    return Promise.resolve(rows.slice(offset, offset + limit));
  }

  async idsPage(market: MarketContext, filter: CreditListFilter, sort: CreditSort, limit: number) {
    return (await this.page(market, filter, sort, 0, limit)).map((r) => r.id);
  }

  count(market: MarketContext, filter: CreditListFilter) {
    return Promise.resolve(this.#rows(market).filter((r) => matches(r, filter)).length);
  }

  countByStatus(market: MarketContext): Promise<CreditStatusCounts> {
    const counts = Object.fromEntries(ADMIN_CREDIT_STATUSES.map((s) => [s, 0])) as Record<
      AdminCreditStatus,
      number
    >;
    for (const r of this.#rows(market)) counts[r.status] += 1;
    return Promise.resolve(counts);
  }

  standing(_market: MarketContext, credits: readonly AdminCreditRecord[]) {
    return Promise.resolve(
      new Map([...this.standings].filter(([id]) => credits.some((credit) => credit.id === id))),
    );
  }

  /** The same of a promotion's credit, by the journal of its grant. */
  readonly grantStandings = new Map<string, CreditInQuestion>();
  grantStanding(_market: MarketContext, grants: readonly string[]) {
    return Promise.resolve(new Map([...this.grantStandings].filter(([id]) => grants.includes(id))));
  }

  summary(_market: MarketContext, now: Temporal.Instant, soon: Temporal.Instant) {
    this.asked.push({ now, soon });
    return Promise.resolve(this.figures);
  }

  byIds(market: MarketContext, ids: readonly Id<'WalletCreditRequest'>[]) {
    return Promise.resolve(this.#rows(market).filter((r) => ids.includes(r.id)));
  }
}

/** In-memory {@link CreditPeople}: `customersAnswer` set to a word answers that to every read. */
export class FakeCreditPeople implements CreditPeople {
  readonly people = new Map<string, CreditCustomerName>();
  readonly staff = new Map<string, string>();
  customersAnswer: 'denied' | 'unavailable' | null = null;
  capped = false;
  readonly searched: string[] = [];

  customers(_context: CallContext, ids: readonly Id<'Account'>[]) {
    return Promise.resolve(
      this.customersAnswer ??
        new Map([...this.people].filter(([id]) => (ids as readonly string[]).includes(id))),
    );
  }

  search(_context: CallContext, term: string) {
    this.searched.push(term);
    return Promise.resolve(
      this.customersAnswer ?? {
        accountIds: [...this.people]
          .filter(([, { displayName }]) => displayName?.toLowerCase().includes(term.toLowerCase()))
          .map(([id]) => id as Id<'Account'>),
        capped: this.capped,
      },
    );
  }

  admins(_context: CallContext, ids: readonly Id<'Account'>[]) {
    return Promise.resolve(
      new Map([...this.staff].filter(([id]) => (ids as readonly string[]).includes(id))),
    );
  }
}
