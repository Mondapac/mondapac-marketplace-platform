import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  TaxEvidenceFile,
  TaxEvidenceRepository,
} from '../../src/modules/sellers/application/ports/tax-evidence';
import type {
  ReplacedTaxPeriod,
  TaxRegistrationChange,
  TaxRegistrationDraft,
  TaxRegistrationStore,
} from '../../src/modules/sellers/application/ports/tax-registration.store';
import type { TaxReport, TaxReportClosing } from '../../src/modules/sellers/domain/tax-report';
import type { TaxRegistrationStanding } from '../../src/modules/sellers/domain/tax-registration-standing';
import type { InMemoryTaxProfiles } from './sellers-register-fakes';
import type { Snapshottable } from './sellers-submit-fakes';

// In-memory stand-ins of the ports of tax section PR 0.5. The PostgreSQL behaviour is covered by
// test/db/sellers-tax-registration.db-spec.ts.

const restore = <K, V>(rows: Map<K, V>) => {
  const copy = new Map(rows);
  return () => {
    rows.clear();
    for (const [key, value] of copy) rows.set(key, value);
  };
};

export class InMemoryTaxRegistrations implements TaxRegistrationStore, Snapshottable {
  readonly standings = new Map<string, TaxRegistrationStanding>();
  readonly drafts = new Map<string, TaxRegistrationDraft>();
  readonly changeRows = new Map<string, TaxRegistrationChange>();
  readonly reports = new Map<string, TaxReport>();

  constructor(private readonly profiles?: InMemoryTaxProfiles) {}

  snapshot() {
    const back = [
      restore(this.standings),
      restore(this.drafts),
      restore(this.changeRows),
      restore(this.reports),
    ];
    return () => back.forEach((undo) => undo());
  }

  standing(market: MarketContext, sellerId: Id<'Seller'>, periodId: Id<'TaxRegistrationPeriod'>) {
    return Promise.resolve(
      this.standings.get(`${market.marketId}|${sellerId}|${periodId}`) ?? null,
    );
  }

  saveStanding(market: MarketContext, sellerId: Id<'Seller'>, standing: TaxRegistrationStanding) {
    const key = `${market.marketId}|${sellerId}|${standing.periodId}`;
    if ((this.standings.get(key)?.version ?? 0) !== standing.version - 1) {
      return Promise.resolve(false);
    }
    this.standings.set(key, standing);
    return Promise.resolve(true);
  }

  /** Counted by the real store only (test/db/sellers-tax-registration.db-spec.ts). */
  readiness() {
    return Promise.resolve({
      approved: 0,
      differs: 0,
      notChecked: 0,
      closedWhen: { warn: 0, close: 0 },
    });
  }

  addDraft(market: MarketContext, draft: TaxRegistrationDraft) {
    this.drafts.set(`${market.marketId}|${draft.id}`, draft);
    return Promise.resolve();
  }

  draft(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'TaxRegistrationChange'>,
    accountId: Id<'Account'>,
  ) {
    const draft = this.drafts.get(`${market.marketId}|${id}`);
    return Promise.resolve(
      draft?.sellerId === sellerId && draft.accountId === accountId ? draft : null,
    );
  }

  deleteDraft(market: MarketContext, id: Id<'TaxRegistrationChange'>) {
    return Promise.resolve(this.drafts.delete(`${market.marketId}|${id}`));
  }

  purgeDrafts(market: MarketContext, before: Temporal.Instant) {
    let count = 0;
    for (const [key, draft] of this.drafts) {
      if (!key.startsWith(`${market.marketId}|`)) continue;
      if (draft.createdAt.epochMilliseconds >= before.epochMilliseconds) continue;
      this.drafts.delete(key);
      count += 1;
    }
    return Promise.resolve(count);
  }

  addChange(market: MarketContext, change: TaxRegistrationChange) {
    this.changeRows.set(`${market.marketId}|${change.id}`, change);
    return Promise.resolve();
  }

  changes(market: MarketContext, sellerId: Id<'Seller'>, limit: number) {
    return Promise.resolve(
      [...this.changeRows]
        .filter(([key, row]) => key.startsWith(`${market.marketId}|`) && row.sellerId === sellerId)
        .map(([, row]) => row)
        .reverse()
        .slice(0, limit),
    );
  }

  replacedPeriods(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly ReplacedTaxPeriod[]> {
    const rows = this.profiles?.replaced.get(`${market.marketId}|${sellerId}`) ?? [];
    return Promise.resolve([...rows].reverse().slice(0, limit));
  }

  #reportsOf(market: MarketContext, sellerId: Id<'Seller'>): readonly TaxReport[] {
    return [...this.reports]
      .filter(([key, row]) => key.startsWith(`${market.marketId}|`) && row.sellerId === sellerId)
      .map(([, row]) => row);
  }

  addReport(market: MarketContext, report: TaxReport) {
    if (this.#reportsOf(market, report.sellerId).some((row) => row.status === 'open')) {
      return Promise.reject(new Error('unique: one open report'));
    }
    this.reports.set(`${market.marketId}|${report.id}`, report);
    return Promise.resolve();
  }

  latestReport(market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.#reportsOf(market, sellerId).at(-1) ?? null);
  }

  latestMatchedReport(market: MarketContext, sellerId: Id<'Seller'>) {
    const matched = this.#reportsOf(market, sellerId).filter((row) => row.status === 'matched');
    return Promise.resolve(matched.at(-1) ?? null);
  }

  reportsSince(market: MarketContext, sellerId: Id<'Seller'>, since: Temporal.Instant) {
    return Promise.resolve(
      this.#reportsOf(market, sellerId).filter(
        (row) => row.createdAt.epochMilliseconds > since.epochMilliseconds,
      ).length,
    );
  }

  closeReport(
    market: MarketContext,
    report: Pick<TaxReport, 'id' | 'sellerId' | 'version'>,
    closing: TaxReportClosing,
    at: Temporal.Instant,
  ) {
    const key = `${market.marketId}|${report.id}`;
    const row = this.reports.get(key);
    if (row?.status !== 'open' || row.version !== report.version) return Promise.resolve(false);
    this.reports.set(key, { ...row, ...closing, closedAt: at, version: row.version + 1 });
    return Promise.resolve(true);
  }
}

export class InMemoryTaxEvidence implements TaxEvidenceRepository, Snapshottable {
  readonly rows = new Map<string, TaxEvidenceFile>();
  /** What `endedBefore` answers: the real rule is the database's. */
  ended: readonly TaxEvidenceFile[] = [];

  snapshot() {
    return restore(this.rows);
  }

  #of(market: MarketContext): TaxEvidenceFile[] {
    return [...this.rows]
      .filter(([key]) => key.startsWith(`${market.marketId}|`))
      .map(([, row]) => row);
  }

  add(market: MarketContext, file: TaxEvidenceFile) {
    this.rows.set(`${market.marketId}|${file.id}`, file);
    return Promise.resolve();
  }

  find(market: MarketContext, sellerId: Id<'Seller'>, ids: readonly Id<'TaxEvidenceFile'>[]) {
    return Promise.resolve(
      this.#of(market).filter((row) => row.sellerId === sellerId && ids.includes(row.id)),
    );
  }

  ofChanges(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    changeIds: readonly Id<'TaxRegistrationChange'>[],
  ) {
    return Promise.resolve(
      this.#of(market).filter(
        (row) =>
          row.sellerId === sellerId && row.changeId !== null && changeIds.includes(row.changeId),
      ),
    );
  }

  async attach(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    ids: readonly Id<'TaxEvidenceFile'>[],
    accountId: Id<'Account'>,
    changeId: Id<'TaxRegistrationChange'>,
  ) {
    const free = (await this.find(market, sellerId, ids)).filter(
      (row) => row.changeId === null && row.uploadedBy === accountId,
    );
    for (const row of free) this.rows.set(`${market.marketId}|${row.id}`, { ...row, changeId });
    return free.length;
  }

  removeUnused(market: MarketContext, id: Id<'TaxEvidenceFile'>) {
    const key = `${market.marketId}|${id}`;
    return Promise.resolve(this.rows.get(key)?.changeId === null && this.rows.delete(key));
  }

  unusedBefore(market: MarketContext, before: Temporal.Instant, limit: number) {
    return Promise.resolve(
      this.#of(market)
        .filter(
          (row) =>
            row.changeId === null && row.uploadedAt.epochMilliseconds < before.epochMilliseconds,
        )
        .slice(0, limit),
    );
  }

  endedBefore() {
    return Promise.resolve(this.ended);
  }

  markPurged(market: MarketContext, id: Id<'TaxEvidenceFile'>, at: Temporal.Instant) {
    const key = `${market.marketId}|${id}`;
    const row = this.rows.get(key);
    if (row === undefined || row.purgedAt !== null) return Promise.resolve(false);
    this.rows.set(key, { ...row, purgedAt: at });
    return Promise.resolve(true);
  }
}
