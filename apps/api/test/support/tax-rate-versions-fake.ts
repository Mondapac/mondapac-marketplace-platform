import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  RateVersionRecord,
  RateVersionRepository,
  VersionStamp,
} from '../../src/modules/tax/application/ports/rate-version.repository';
import { inForceAt, type RateTable } from '../../src/modules/tax/domain/rate-version';
import { StaleAggregateError } from '../../src/platform/unit-of-work/errors';

/** A scheduled version with a start, as the store reads it. */
export const startedVersion = (
  id: Id<'TaxStrategy'>,
  startsAt: Temporal.Instant,
  rates: RateTable,
): RateVersionRecord => {
  const by = id as string as Id<'Account'>;
  return {
    id,
    version: 2,
    name: 'Version',
    status: 'scheduled',
    rates,
    unnamedCategoryRateBps: null,
    startsAt,
    startsNow: false,
    scheduledAt: startsAt.subtract({ hours: 24 }),
    scheduledBy: by,
    scheduleReason: 'Agreed with the tax adviser.',
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    createdAt: startsAt.subtract({ hours: 48 }),
    updatedAt: startsAt.subtract({ hours: 24 }),
    updatedBy: by,
  };
};

/** The rate versions of one Market in memory, with the row version check of the real store. */
export class MemoryRateVersions implements RateVersionRepository {
  readonly rows = new Map<string, RateVersionRecord>();
  /** The instants `inForceAt` was asked for. */
  readonly asked: Temporal.Instant[] = [];
  damaged = false;
  locks = 0;

  put(record: RateVersionRecord): void {
    this.rows.set(record.id, record);
  }
  list(_market: MarketContext, limit: number) {
    return Promise.resolve([...this.rows.values()].reverse().slice(0, limit));
  }
  scheduled() {
    return Promise.resolve([...this.rows.values()].filter((row) => row.status === 'scheduled'));
  }
  find(_market: MarketContext, id: Id<'TaxStrategy'>) {
    return Promise.resolve(this.rows.get(id) ?? null);
  }
  async inForceAt(_market: MarketContext, instant: Temporal.Instant) {
    this.asked.push(instant);
    if (this.damaged) throw new Error('tax.stored-rates-invalid');
    return inForceAt(await this.scheduled(), instant);
  }
  countDrafts() {
    return Promise.resolve([...this.rows.values()].filter((row) => row.status === 'draft').length);
  }
  lock() {
    this.locks += 1;
    return Promise.resolve();
  }
  insertDraft(_market: MarketContext, draft: Parameters<RateVersionRepository['insertDraft']>[1]) {
    this.#mustHoldLock();
    this.put({
      id: draft.id,
      version: 1,
      name: draft.name,
      status: 'draft',
      rates: draft.rates,
      unnamedCategoryRateBps: null,
      startsAt: draft.start.now ? null : draft.start.at,
      startsNow: draft.start.now,
      scheduledAt: null,
      scheduledBy: null,
      scheduleReason: null,
      cancelledAt: null,
      cancelledBy: null,
      cancelReason: null,
      createdAt: draft.at,
      updatedAt: draft.at,
      updatedBy: draft.by,
    });
    return Promise.resolve();
  }
  saveDraft(_market: MarketContext, draft: Parameters<RateVersionRepository['saveDraft']>[1]) {
    return this.#write(draft, 'draft', {
      name: draft.name,
      rates: draft.rates,
      startsAt: draft.start.now ? null : draft.start.at,
      startsNow: draft.start.now,
    });
  }
  removeDraft(
    _market: MarketContext,
    { id, expectedVersion }: Pick<VersionStamp, 'id' | 'expectedVersion'>,
  ) {
    this.#row(id, expectedVersion, 'draft');
    this.rows.delete(id);
    return Promise.resolve();
  }
  schedule(_market: MarketContext, change: Parameters<RateVersionRepository['schedule']>[1]) {
    return this.#write(change, 'draft', {
      status: 'scheduled',
      startsAt: change.startsAt,
      scheduledAt: change.at,
      scheduledBy: change.by,
      scheduleReason: change.reason,
    });
  }
  cancel(_market: MarketContext, change: Parameters<RateVersionRepository['cancel']>[1]) {
    return this.#write(change, 'scheduled', {
      status: 'cancelled',
      cancelledAt: change.at,
      cancelledBy: change.by,
      cancelReason: change.reason,
    });
  }

  #mustHoldLock() {
    if (this.locks === 0) throw new Error('a write without the lock of the Market');
  }
  #row(id: string, expectedVersion: number, status: RateVersionRecord['status']) {
    this.#mustHoldLock();
    const row = this.rows.get(id);
    if (row === undefined || row.version !== expectedVersion || row.status !== status) {
      throw new StaleAggregateError('TaxRateVersion', id);
    }
    return row;
  }
  #write(stamp: VersionStamp, from: RateVersionRecord['status'], data: Partial<RateVersionRecord>) {
    const row = this.#row(stamp.id, stamp.expectedVersion, from);
    this.put({
      ...row,
      ...data,
      version: row.version + 1,
      updatedAt: stamp.at,
      updatedBy: stamp.by,
    });
    return Promise.resolve();
  }
}
