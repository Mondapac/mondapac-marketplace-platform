import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  CommissionPreviewReader,
  MarketCommissionRepository,
  StoredMarketCommission,
} from '../../src/modules/commission-payouts/application/ports/market-commission.repository';
import type { CategoryDifferenceRepository } from '../../src/modules/commission-payouts/application/ports/category-difference.repository';
import type {
  CategoryDifferences,
  CategoryDifferenceVersion,
} from '../../src/modules/commission-payouts/domain/category-difference';
import type { ExclusiveCommissionRule } from '../../src/modules/commission-payouts/domain/commission';
import {
  PAYOUT_SETTINGS,
  type DatedPayoutNumbers,
} from '../../src/modules/commission-payouts/domain/payout-settings';
import type {
  CommissionedSales,
  MarketCommissionVersion,
} from '../../src/modules/commission-payouts/domain/market-commission-change';

type DifferenceId = Id<'CategoryDifferenceVersion'>;
type VersionId = Id<'MarketCommissionVersion'>;

/** The Market's commission versions in memory, for one Market, with the table's uniqueness. */
export class MemoryCommissionVersions implements MarketCommissionRepository {
  rows: MarketCommissionVersion[] = [];
  readonly starts = new Set<VersionId>();
  /** Thrown by the next write, as the database would. */
  refusal: Error | null = null;

  versions(): Promise<StoredMarketCommission> {
    const live = this.rows.filter(({ cancelled }) => cancelled === null);
    return Promise.resolve({
      generalRate: live.flatMap(({ setting, value, startsAt }) =>
        setting === 'general-rate' && value !== null && 'rateBps' in value
          ? [{ startsAt, value: (value as { readonly rateBps: number }).rateBps }]
          : [],
      ),
      exclusiveRule: live.flatMap(({ setting, value, startsAt }) =>
        setting === 'exclusive-customer'
          ? [{ startsAt, value: value as ExclusiveCommissionRule | null }]
          : [],
      ),
    });
  }
  payoutNumbers() {
    const live = this.rows.filter(({ cancelled }) => cancelled === null);
    return Promise.resolve(
      Object.fromEntries(
        PAYOUT_SETTINGS.map((setting) => [
          setting,
          live.flatMap(({ setting: other, value, startsAt }) =>
            other === setting && value !== null && 'number' in value
              ? [{ startsAt, value: value.number }]
              : [],
          ),
        ]),
      ) as unknown as DatedPayoutNumbers<number>,
    );
  }
  differences: CategoryDifferences = new Map();
  categoryDifferences() {
    return Promise.resolve(this.differences);
  }
  disputeLeadDays(): never {
    throw new Error('not used here');
  }
  live() {
    return Promise.resolve(this.rows.filter(({ cancelled }) => cancelled === null));
  }
  history(_market: MarketContext, limit: number) {
    const decided = this.rows.filter(({ startsAt }) => startsAt !== null).reverse();
    return Promise.resolve(decided.slice(0, limit));
  }
  find(_market: MarketContext, id: VersionId) {
    return Promise.resolve(this.rows.find((row) => row.id === id) ?? null);
  }
  add(_market: MarketContext, versions: readonly MarketCommissionVersion[]) {
    if (this.refusal !== null) return Promise.reject(this.refusal);
    this.rows.push(...versions);
    return Promise.resolve();
  }
  cancel(
    _market: MarketContext,
    id: VersionId,
    cancelled: NonNullable<MarketCommissionVersion['cancelled']>,
  ) {
    if (this.refusal !== null) return Promise.reject(this.refusal);
    this.rows = this.rows.map((row) => (row.id === id ? { ...row, cancelled } : row));
    return Promise.resolve(true);
  }
  startedUnrecorded(_market: MarketContext, now: Temporal.Instant) {
    const started = this.rows.filter(
      ({ id, startsAt, cancelled }) =>
        startsAt !== null &&
        cancelled === null &&
        !this.starts.has(id) &&
        Temporal.Instant.compare(startsAt, now) <= 0,
    );
    return Promise.resolve(started);
  }
  recordStart(_market: MarketContext, id: VersionId) {
    const first = !this.starts.has(id);
    this.starts.add(id);
    return Promise.resolve(first);
  }
}

/**
 * The categories' differences in memory, for one Market. With `mirror` every write also shows in what the
 * other readers of a commission see, as one table does.
 */
export class MemoryCategoryDifferences implements CategoryDifferenceRepository {
  rows: CategoryDifferenceVersion[] = [];
  readonly starts = new Set<DifferenceId>();
  locked = 0;
  /** Thrown by the next write, as the database would. */
  refusal: Error | null = null;

  constructor(private readonly mirror: { differences: CategoryDifferences } | null = null) {}

  lock() {
    this.locked += 1;
    return Promise.resolve();
  }
  live() {
    return Promise.resolve(this.#live());
  }
  history(_market: MarketContext, limit: number) {
    const decided = this.rows.filter((row) => row.decided !== null).reverse();
    return Promise.resolve(decided.slice(0, limit));
  }
  find(_market: MarketContext, id: DifferenceId) {
    return Promise.resolve(this.rows.find((row) => row.id === id) ?? null);
  }
  add(_market: MarketContext, versions: readonly CategoryDifferenceVersion[]) {
    if (this.refusal !== null) return Promise.reject(this.refusal);
    this.rows.push(...versions);
    this.#show();
    return Promise.resolve();
  }
  cancel(
    _market: MarketContext,
    id: DifferenceId,
    cancelled: NonNullable<CategoryDifferenceVersion['cancelled']>,
  ) {
    this.rows = this.rows.map((row) => (row.id === id ? { ...row, cancelled } : row));
    this.#show();
    return Promise.resolve(true);
  }
  recent(_market: MarketContext, since: Temporal.Instant) {
    return Promise.resolve(
      this.rows.filter(
        ({ decided }) => decided !== null && Temporal.Instant.compare(decided.startsAt, since) > 0,
      ),
    );
  }
  startedUnrecorded(_market: MarketContext, now: Temporal.Instant) {
    return Promise.resolve(
      this.#live().filter(
        ({ id, decided }) =>
          decided !== null &&
          !this.starts.has(id) &&
          Temporal.Instant.compare(decided.startsAt, now) <= 0,
      ),
    );
  }
  recordStart(_market: MarketContext, id: DifferenceId) {
    const first = !this.starts.has(id);
    this.starts.add(id);
    return Promise.resolve(first);
  }

  #live() {
    return this.rows.filter(({ cancelled }) => cancelled === null);
  }
  #show() {
    if (this.mirror === null) return;
    const live = this.#live();
    this.mirror.differences = new Map(
      live.map(({ categoryId }) => [
        categoryId,
        live
          .filter((row) => row.categoryId === categoryId)
          .map(({ decided, differenceBps, createdAt }) => ({
            ...{ startsAt: decided?.startsAt ?? null, value: differenceBps, decidedAt: createdAt },
          })),
      ]),
    );
  }
}

export class MemoryPreview implements CommissionPreviewReader {
  sales: CommissionedSales[] = [];
  readonly asked: { readonly currency: string; readonly since: string }[] = [];

  salesSince(
    _market: MarketContext,
    { currency, since }: { readonly currency: string; readonly since: Temporal.Instant },
  ) {
    this.asked.push({ currency, since: since.toString() });
    return Promise.resolve(this.sales);
  }
}
