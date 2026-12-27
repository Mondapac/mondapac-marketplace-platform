import { createHash } from 'node:crypto';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type {
  CallContext,
  ContentHash,
  Id,
  MarketContext,
  PendingEvent,
  Result,
} from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../src/platform/events/outbox-writer';
import type { EventDelivery } from '../../src/platform/events/event-delivery';
import type {
  HandledOnce,
  UnitOfWork,
  UnitOfWorkOptions,
} from '../../src/platform/unit-of-work/unit-of-work';
import type {
  ApprovedZones,
  BusinessFileRevisionRepository,
  RevisionAddRefused,
} from '../../src/modules/sellers/application/ports/business-file-revision.repository';
import type { ChangeNoteCipher } from '../../src/modules/sellers/application/ports/change-note-cipher';
import type { ChangesRequestRepository } from '../../src/modules/sellers/application/ports/changes-request.repository';
import type {
  ChangesRequest,
  SealedChangeNote,
} from '../../src/modules/sellers/domain/changes-request';
import type {
  RateCounter,
  RateCounterRepository,
} from '../../src/modules/sellers/application/ports/rate-counter.repository';
import type {
  ReviewerNoticeResult,
  ReviewerNotifier,
} from '../../src/modules/sellers/application/ports/reviewer-notifier';
import type {
  RevisionContentSealer,
  SealedRevision,
} from '../../src/modules/sellers/application/ports/revision-content-sealer';
import type { SellerAccessReader } from '../../src/modules/sellers/application/ports/seller-access-reader';
import { SellerAccountAccessRefused } from '../../src/modules/sellers/application/ports/seller-account-directory';
import type {
  SellerAccountDirectory,
  SellerAccountEntry,
  SellerStateCounts,
} from '../../src/modules/sellers/application/ports/seller-account-directory';
import type {
  AccessDecisionAnswer,
  DecisionByBasis,
  SellerAccessDecider,
} from '../../src/modules/sellers/application/ports/seller-access-decider';
import type { ReviewCheckRepository } from '../../src/modules/sellers/application/ports/review-check.repository';
import type {
  ClaimOutcome,
  IdentifierClaimRepository,
} from '../../src/modules/sellers/application/ports/identifier-claim.repository';
import type {
  AdminFlagCode,
  AdminFlagRepository,
} from '../../src/modules/sellers/application/ports/admin-flag.repository';
import type { IdentifierIndexKey } from '../../src/modules/sellers/domain/business-identifier';
import type {
  ChecklistTick,
  ManualRegisterCheck,
} from '../../src/modules/sellers/domain/review-check';
import type { SellerFileRepository } from '../../src/modules/sellers/application/ports/seller-file.repository';
import type {
  SellerActivityRequestRepository,
  StoredActivityRequest,
} from '../../src/modules/sellers/application/ports/seller-activity-request.repository';
import type {
  ShopSlugHolder,
  ShopSlugRepository,
  SlugHoldOutcome,
} from '../../src/modules/sellers/application/ports/shop-slug.repository';
import {
  canonicalContent,
  parseContent,
  type BusinessFileContent,
  type BusinessFileRevision,
} from '../../src/modules/sellers/domain/business-file-revision';
import type { RateReservation } from '../../src/modules/sellers/domain/rate-limits';
import type {
  Sealed,
  SealedField,
  SealedRevisionContent,
} from '../../src/modules/sellers/domain/sealed';
import type {
  SealedFieldValues,
  SellerFileCipher,
} from '../../src/modules/sellers/application/ports/seller-file-cipher';
import { SellerFile } from '../../src/modules/sellers/domain/seller-file';
import type { AccessState } from '../../src/modules/sellers/domain/seller-status';
import type { ShopSlug } from '../../src/modules/sellers/domain/shop-slug';

// In-memory stand-ins of the slice 5b ports for suites without a database (sellers design 3.1,
// 7.1a, 7.3, 7.5). What the real stores add (row locks, unique keys, the privilege rules) is
// covered by test/db/sellers-submit.db-spec.ts; these fakes keep the same compare-and-set rules
// and the same keys, and a transactional unit of work that drops every write of a unit that ends
// in `err` or throws, as the real one rolls back.

/** A store that can be copied and put back: what the transactional unit rolls back to. */
export interface Snapshottable {
  snapshot(): () => void;
}

/** `run` rolls back every registered store on `err` and on an exception; `runOnce` has an inbox. */
export class TransactionalUnitOfWork implements UnitOfWork {
  readonly readOnly: boolean[] = [];
  readonly handled = new Set<string>();
  /** Whether a unit of work runs now: shows what a use case calls outside its own units. */
  open = false;

  constructor(private readonly stores: readonly Snapshottable[]) {}

  async run<T, E>(
    _market: MarketContext,
    work: () => Promise<Result<T, E>>,
    options?: UnitOfWorkOptions,
  ): Promise<Result<T, E>> {
    this.readOnly.push(options?.readOnly === true);
    const restores = this.stores.map((store) => store.snapshot());
    const outer = this.open;
    this.open = true;
    try {
      const result = await work();
      if (!result.ok) restores.forEach((restore) => restore());
      return result;
    } catch (error) {
      restores.forEach((restore) => restore());
      throw error;
    } finally {
      this.open = outer;
    }
  }

  async runOnce<T, E>(
    market: MarketContext,
    delivery: EventDelivery,
    work: () => Promise<Result<T, E>>,
  ): Promise<Result<HandledOnce<T>, E>> {
    const key = `${market.marketId}|${delivery.eventId}|${delivery.subscriber}`;
    if (this.handled.has(key)) return ok({ handled: false });
    const done = await this.run(market, work);
    if (!done.ok) return done;
    this.handled.add(key);
    return ok({ handled: true, value: done.value });
  }
}

const copyMap = <K, V>(map: Map<K, V>): (() => void) => {
  const copy = new Map(map);
  return () => {
    map.clear();
    for (const [key, value] of copy) map.set(key, value);
  };
};

/** The seller files, with the version compare-and-set of `saveDraft` and `recordChange`. */
export class InMemoryFiles implements SellerFileRepository, Snapshottable {
  readonly stored = new Map<string, SellerFile['state']>();
  /** Runs at the start of a write, before its compare: a concurrent writer gets in here. */
  beforeWrite: (() => void) | null = null;

  key = (market: MarketContext, sellerId: string) => `${market.marketId}|${sellerId}`;

  snapshot() {
    return copyMap(this.stored);
  }

  add(file: SellerFile): void {
    this.stored.set(`${file.state.marketId}|${file.state.sellerId}`, file.state);
  }

  addWithRoots(): Promise<boolean> {
    return Promise.reject(new Error('not used here'));
  }

  draftZones(): Promise<ReadonlyMap<Id<'Seller'>, string>> {
    return Promise.reject(new Error('not used here'));
  }

  existingIds(): Promise<ReadonlySet<Id<'Seller'>>> {
    return Promise.reject(new Error('not used here'));
  }

  findById(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerFile | null> {
    const state = this.stored.get(this.key(market, sellerId));
    return Promise.resolve(state === undefined ? null : SellerFile.restore(state));
  }

  saveDraft(market: MarketContext, file: SellerFile): Promise<boolean> {
    this.beforeWrite?.();
    const key = this.key(market, file.state.sellerId);
    const current = this.stored.get(key);
    if (current === undefined || current.version !== file.persistedVersion) {
      return Promise.resolve(false);
    }
    this.stored.set(key, file.state);
    return Promise.resolve(true);
  }

  recordChange(market: MarketContext, file: SellerFile): Promise<boolean> {
    this.beforeWrite?.();
    const key = this.key(market, file.state.sellerId);
    const current = this.stored.get(key);
    if (current === undefined || current.version !== file.persistedVersion) {
      return Promise.resolve(false);
    }
    this.stored.set(key, {
      ...current,
      version: file.state.version,
      lastChangedAt: file.state.lastChangedAt,
    });
    return Promise.resolve(true);
  }

  /** Takes the row lock: the version must still be the one read; nothing changes. */
  hold(market: MarketContext, file: SellerFile): Promise<boolean> {
    this.beforeWrite?.();
    const current = this.stored.get(this.key(market, file.state.sellerId));
    return Promise.resolve(current !== undefined && current.version === file.persistedVersion);
  }

  /** The approved pointer and the public store name an approval wrote, by file key. */
  readonly approvals = new Map<string, { revisionId: string; publicStoreName: string }>();

  recordDecision(
    market: MarketContext,
    file: SellerFile,
    approval: {
      readonly revisionId: Id<'BusinessFileRevision'>;
      readonly publicStoreName: string;
    } | null,
  ): Promise<boolean> {
    if (file.state.version !== file.persistedVersion + 1) {
      throw new RangeError('recordDecision: one change raises the version by exactly one');
    }
    this.beforeWrite?.();
    const key = this.key(market, file.state.sellerId);
    const current = this.stored.get(key);
    if (current === undefined || current.version !== file.persistedVersion) {
      return Promise.resolve(false);
    }
    this.stored.set(key, {
      ...current,
      version: file.state.version,
      lastChangedAt: file.state.lastChangedAt,
      decisionIntent: file.state.decisionIntent,
      hasApprovedRevision: file.state.hasApprovedRevision,
      changesRevisionId: file.state.changesRevisionId,
    });
    if (approval !== null) this.approvals.set(key, { ...approval });
    return Promise.resolve(true);
  }

  staleDecisionIntents(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<readonly Id<'Seller'>[]> {
    return Promise.resolve(
      [...this.stored.values()]
        .filter(
          (state) =>
            state.marketId === market.marketId &&
            state.decisionIntent !== null &&
            Temporal.Instant.compare(state.decisionIntent.since, before) < 0,
        )
        .sort((a, b) => Temporal.Instant.compare(a.decisionIntent!.since, b.decisionIntent!.since))
        .slice(0, limit)
        .map((state) => state.sellerId),
    );
  }

  /** The seller has chosen its business activities, without the version moving. */
  chooseActivity(market: MarketContext, sellerId: Id<'Seller'>): void {
    const key = this.key(market, sellerId);
    const state = this.stored.get(key)!;
    this.stored.set(key, { ...state, draft: { ...state.draft, activityRequested: true } });
  }

  /** The seller has answered the tax question with a no, without the version moving. */
  answerTax(market: MarketContext, sellerId: Id<'Seller'>): void {
    const key = this.key(market, sellerId);
    const state = this.stored.get(key)!;
    this.stored.set(key, {
      ...state,
      draft: { ...state.draft, taxRegistration: { registered: false, effectiveFrom: null } },
    });
  }

  /** The file has an open changes request, without the version moving (tests of the readers). */
  askChanges(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    revisionId: Id<'BusinessFileRevision'>,
  ): void {
    const key = this.key(market, sellerId);
    this.stored.set(key, { ...this.stored.get(key)!, changesRevisionId: revisionId });
  }

  /** Marks the file as having an approved revision (slice 7 sets the pointer; here the state). */
  approve(market: MarketContext, sellerId: Id<'Seller'>): void {
    const key = this.key(market, sellerId);
    this.stored.set(key, { ...this.stored.get(key)!, hasApprovedRevision: true });
  }
}

/** Revisions with the keys of data design 3.2: one pending per file, the number, the id. */
export class InMemoryRevisions implements BusinessFileRevisionRepository, Snapshottable {
  readonly rows = new Map<string, { revision: BusinessFileRevision; sealed: SealedRevision }>();
  /** Runs at the start of `saveWithdrawal`, before its status compare: a decision gets in here. */
  beforeWithdrawal: (() => void) | null = null;

  snapshot() {
    return copyMap(this.rows);
  }

  private of(market: MarketContext, sellerId: string) {
    return [...this.rows.entries()]
      .filter(([key]) => key.startsWith(`${market.marketId}|${sellerId}|`))
      .map(([, row]) => row.revision);
  }

  add(
    market: MarketContext,
    revision: BusinessFileRevision,
    sealed: SealedRevision,
  ): Promise<Result<void, RevisionAddRefused>> {
    const own = this.of(market, revision.sellerId);
    if (own.some((candidate) => candidate.id === revision.id)) {
      return Promise.resolve(err({ code: 'revision.id-taken' }));
    }
    if (revision.status === 'pending' && own.some((candidate) => candidate.status === 'pending')) {
      return Promise.resolve(err({ code: 'revision.pending-exists' }));
    }
    if (own.some((candidate) => candidate.revisionNo === revision.revisionNo)) {
      return Promise.resolve(err({ code: 'revision.number-taken' }));
    }
    this.rows.set(`${market.marketId}|${revision.sellerId}|${revision.id}`, { revision, sealed });
    return Promise.resolve(ok(undefined));
  }

  findLatest(market: MarketContext, sellerId: Id<'Seller'>) {
    const own = this.of(market, sellerId).sort((a, b) => b.revisionNo - a.revisionNo);
    return Promise.resolve(own[0] ?? null);
  }

  findPending(market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(
      this.of(market, sellerId).find((candidate) => candidate.status === 'pending') ?? null,
    );
  }

  findApproved(market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(
      this.of(market, sellerId).find((candidate) => candidate.status === 'approved') ?? null,
    );
  }

  findById(market: MarketContext, sellerId: Id<'Seller'>, id: Id<'BusinessFileRevision'>) {
    return Promise.resolve(this.rows.get(`${market.marketId}|${sellerId}|${id}`)?.revision ?? null);
  }

  saveWithdrawal(market: MarketContext, revision: BusinessFileRevision): Promise<boolean> {
    this.beforeWithdrawal?.();
    const key = `${market.marketId}|${revision.sellerId}|${revision.id}`;
    const row = this.rows.get(key);
    if (row === undefined || row.revision.status !== 'pending' || revision.status !== 'withdrawn') {
      return Promise.resolve(false);
    }
    this.rows.set(key, { ...row, revision });
    return Promise.resolve(true);
  }

  approvedZones(market: MarketContext, sellerIds: readonly Id<'Seller'>[]) {
    const found = new Map<Id<'Seller'>, ApprovedZones>();
    for (const sellerId of sellerIds) {
      const approved = this.of(market, sellerId).find(
        (candidate) => candidate.status === 'approved',
      );
      if (approved !== undefined) {
        found.set(sellerId, {
          operatingTimezone: approved.operatingTimezone,
          addressTimezone: approved.addressTimezone,
          operatingPostcode: approved.operatingPostcode,
        });
      }
    }
    return Promise.resolve(found);
  }

  readSealedContent(market: MarketContext, sellerId: Id<'Seller'>, id: Id<'BusinessFileRevision'>) {
    return Promise.resolve(
      this.rows.get(`${market.marketId}|${sellerId}|${id}`)?.sealed.ciphertext ?? null,
    );
  }

  findWithRegisterName(market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(([key]) => key.startsWith(`${market.marketId}|${sellerId}|`))
        .map(([, row]) => row)
        .filter(({ revision }) => revision.businessNameFromRegister)
        .map(({ revision, sealed }) => ({
          id: revision.id,
          sealed: sealed.ciphertext,
          contentHash: revision.contentHash,
        })),
    );
  }

  replaceWithoutRegisterName(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'BusinessFileRevision'>,
    sealed: SealedRevision,
  ): Promise<boolean> {
    const key = `${market.marketId}|${sellerId}|${id}`;
    const row = this.rows.get(key);
    if (row?.revision.businessNameFromRegister !== true) return Promise.resolve(false);
    // The trigger `business_file_revisions_content_immutable` refuses a pending one.
    if (row.revision.status === 'pending') return Promise.reject(new Error('immutable'));
    const { contentHash } = sealed;
    this.rows.set(key, {
      revision: { ...row.revision, businessNameFromRegister: false, contentHash },
      sealed,
    });
    return Promise.resolve(true);
  }

  readApprovedContents(market: MarketContext, sellerId: Id<'Seller'>, limit: number) {
    const rows = [...this.rows.entries()]
      .filter(([key]) => key.startsWith(`${market.marketId}|${sellerId}|`))
      .map(([, row]) => row)
      .filter(({ revision }) => ['approved', 'superseded'].includes(revision.status))
      .sort((a, b) => b.revision.revisionNo - a.revision.revisionNo);
    const inForce = rows.some(({ revision }) => revision.status === 'approved');
    return Promise.resolve(
      inForce ? rows.slice(0, limit).map(({ sealed }) => sealed.ciphertext) : [],
    );
  }

  saveChangesRequested(market: MarketContext, revision: BusinessFileRevision): Promise<boolean> {
    return this.saveDecision(market, revision);
  }

  saveDecision(market: MarketContext, revision: BusinessFileRevision): Promise<boolean> {
    const key = `${market.marketId}|${revision.sellerId}|${revision.id}`;
    const row = this.rows.get(key);
    if (row === undefined || row.revision.status !== 'pending') return Promise.resolve(false);
    this.rows.set(key, { ...row, revision });
    return Promise.resolve(true);
  }

  /** Puts a revision straight in the store as a decision would (tests of other states). */
  force(market: MarketContext, revision: BusinessFileRevision): void {
    const row = this.rows.get(`${market.marketId}|${revision.sellerId}|${revision.id}`)!;
    this.rows.set(`${market.marketId}|${revision.sellerId}|${revision.id}`, { ...row, revision });
  }
}

/** The changes requests of ADR-0071, by Market, seller and revision. */
export class InMemoryChangesRequests implements ChangesRequestRepository, Snapshottable {
  readonly rows = new Map<string, ChangesRequest>();

  snapshot() {
    return copyMap(this.rows);
  }

  /** The window whose limit each request raised, by the key of `rows`. */
  readonly windows = new Map<string, string>();

  put(market: MarketContext, sellerId: Id<'Seller'>, request: ChangesRequest): void {
    this.rows.set(`${market.marketId}|${sellerId}|${request.revisionId}`, request);
  }

  find(market: MarketContext, sellerId: Id<'Seller'>, revisionId: Id<'BusinessFileRevision'>) {
    return Promise.resolve(this.rows.get(`${market.marketId}|${sellerId}|${revisionId}`) ?? null);
  }

  add(market: MarketContext, sellerId: Id<'Seller'>, request: ChangesRequest): Promise<void> {
    if (this.rows.has(`${market.marketId}|${sellerId}|${request.revisionId}`)) {
      return Promise.reject(new Error('one request per revision'));
    }
    this.put(market, sellerId, request);
    return Promise.resolve();
  }

  extraSubmissionsIn(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    windowStartedAt: Temporal.Instant,
  ): Promise<number> {
    const window = windowStartedAt.toString();
    const own = [...this.rows.keys()].filter((key) =>
      key.startsWith(`${market.marketId}|${sellerId}|`),
    );
    for (const key of own) if (!this.windows.has(key)) this.windows.set(key, window);
    return Promise.resolve(own.filter((key) => this.windows.get(key) === window).length);
  }
}

/** What sellers asked to sell, by Market and seller. */
export class InMemoryActivityRequests implements SellerActivityRequestRepository {
  readonly rows = new Map<string, StoredActivityRequest>();

  find(market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.rows.get(`${market.marketId}|${sellerId}`) ?? null);
  }

  save(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    next: Parameters<SellerActivityRequestRepository['save']>[2],
  ): Promise<void> {
    const { mainActivityId, extraActivityIds, at } = next;
    this.rows.set(`${market.marketId}|${sellerId}`, {
      mainActivityId,
      extraActivityIds,
      requestedAt: at,
    });
    return Promise.resolve();
  }
}

/** Seals a reviewer's text as `sealed:<Market>:<seller>:<text>`; `destroyed` is a shredded key. */
export class FakeChangeNoteCipher implements ChangeNoteCipher {
  destroyed = false;

  seal(market: MarketContext, sellerId: Id<'Seller'>, note: string) {
    return Promise.resolve(
      this.destroyed
        ? err({ code: 'subject-key.destroyed' as const })
        : ok(`sealed:${market.marketId}:${sellerId}:${note}` as SealedChangeNote),
    );
  }

  open(market: MarketContext, sellerId: Id<'Seller'>, sealed: SealedChangeNote) {
    const prefix = `sealed:${market.marketId}:${sellerId}:`;
    if (this.destroyed) return Promise.resolve(err({ code: 'subject-key.destroyed' as const }));
    if (!sealed.startsWith(prefix)) return Promise.reject(new Error('sealed for another seller'));
    return Promise.resolve(ok(sealed.slice(prefix.length)));
  }
}

/** The outbox, with the unique key `(Market, aggregate, version)` that the real table has. */
export class RecordingOutbox implements OutboxWriter, Snapshottable {
  readonly events: PendingEvent[] = [];

  snapshot() {
    const length = this.events.length;
    return () => {
      this.events.length = length;
    };
  }

  append(context: CallContext, appended: readonly PendingEvent[]): Promise<void> {
    for (const event of appended) {
      const clash = this.events.some(
        (kept) =>
          kept.aggregateId === event.aggregateId &&
          kept.aggregateVersion === event.aggregateVersion,
      );
      if (clash) {
        return Promise.reject(
          new Error(`outbox unique key (${context.market.marketId}, aggregate, version) taken`),
        );
      }
    }
    this.events.push(...appended);
    return Promise.resolve();
  }
}

/** Shop slugs with the unique key `(Market, slug)` and the one-held-slug rule I-S1. */
export class InMemorySlugs implements ShopSlugRepository, Snapshottable {
  readonly rows = new Map<
    string,
    { sellerId: Id<'Seller'>; state: 'held' | 'retired'; everPublic: boolean }
  >();

  snapshot() {
    return copyMap(this.rows);
  }

  findBySlug(market: MarketContext, slug: ShopSlug): Promise<ShopSlugHolder | null> {
    const row = this.rows.get(`${market.marketId}|${slug}`);
    return Promise.resolve(row === undefined ? null : { sellerId: row.sellerId, state: row.state });
  }

  hold(
    market: MarketContext,
    input: { readonly sellerId: Id<'Seller'>; readonly slug: ShopSlug },
  ): Promise<SlugHoldOutcome> {
    const key = `${market.marketId}|${input.slug}`;
    const existing = this.rows.get(key);
    if (existing !== undefined) {
      return Promise.resolve(
        existing.sellerId === input.sellerId && existing.state === 'held'
          ? 'already-held'
          : 'taken',
      );
    }
    const other = [...this.rows.entries()].find(
      ([k, row]) => k.startsWith(`${market.marketId}|`) && row.sellerId === input.sellerId,
    );
    if (other !== undefined) throw new Error('I-S1: the seller holds another slug');
    this.rows.set(key, { sellerId: input.sellerId, state: 'held', everPublic: false });
    return Promise.resolve('held');
  }

  markPublic(market: MarketContext, sellerId: Id<'Seller'>): Promise<number> {
    let marked = 0;
    for (const [key, row] of this.rows) {
      if (
        key.startsWith(`${market.marketId}|`) &&
        row.sellerId === sellerId &&
        row.state === 'held' &&
        !row.everPublic
      ) {
        this.rows.set(key, { ...row, everPublic: true });
        marked += 1;
      }
    }
    return Promise.resolve(marked);
  }

  releaseUnpublished(market: MarketContext, sellerId: Id<'Seller'>): Promise<number> {
    let released = 0;
    for (const [key, row] of [...this.rows]) {
      if (
        key.startsWith(`${market.marketId}|`) &&
        row.sellerId === sellerId &&
        row.state === 'held' &&
        !row.everPublic
      ) {
        this.rows.delete(key);
        released += 1;
      }
    }
    return Promise.resolve(released);
  }
}

/** Counters with the fixed window and the guarded release of the two reviewer-notice kinds. */
export class InMemoryCounters implements RateCounterRepository, Snapshottable {
  readonly rows = new Map<string, { count: number; windowStartedAt: Temporal.Instant }>();
  failing = false;
  /** Fails a reserve of this kind only (a store that fails on the second counter). */
  failingKind: string | null = null;

  snapshot() {
    return copyMap(this.rows);
  }

  private keyOf(market: MarketContext, counter: RateCounter) {
    return `${market.marketId}|${counter.limit.kind}|${Buffer.from(counter.keyHash).toString('hex')}`;
  }

  /** The count of the counter of one kind, summed over subjects (a test reads one subject). */
  countOf(kind: string): number {
    return [...this.rows.entries()]
      .filter(([key]) => key.split('|')[1] === kind)
      .reduce((sum, [, row]) => sum + row.count, 0);
  }

  reserve(
    market: MarketContext,
    counters: readonly RateCounter[],
    now: Temporal.Instant,
  ): Promise<readonly RateReservation[]> {
    if (this.failing) return Promise.reject(new Error('counter store down'));
    if (counters.some(({ limit }) => limit.kind === this.failingKind)) {
      return Promise.reject(new Error('counter store down'));
    }
    return Promise.resolve(
      counters.map((counter) => {
        const { limit } = counter;
        const key = this.keyOf(market, counter);
        let row = this.rows.get(key);
        const ended =
          row !== undefined &&
          Temporal.Instant.compare(
            row.windowStartedAt.add({ minutes: limit.windowMinutes }),
            now,
          ) <= 0;
        if (row === undefined || ended) row = { count: 0, windowStartedAt: now };
        row = { ...row, count: row.count + 1 };
        this.rows.set(key, row);
        return { kind: limit.kind, count: row.count, windowStartedAt: row.windowStartedAt };
      }),
    );
  }

  release(
    market: MarketContext,
    counter: RateCounter,
    windowStartedAt: Temporal.Instant,
  ): Promise<boolean> {
    const key = this.keyOf(market, counter);
    const row = this.rows.get(key);
    if (row === undefined || row.count < 1 || !row.windowStartedAt.equals(windowStartedAt)) {
      return Promise.resolve(false);
    }
    this.rows.set(key, { ...row, count: row.count - 1 });
    return Promise.resolve(true);
  }

  purgeStartedBefore(): Promise<number> {
    return Promise.reject(new Error('not used here'));
  }
}

/** The access state `identity` reports; an unknown seller answers null. */
export class FakeAccess implements SellerAccessReader {
  readonly states = new Map<string, AccessState>();
  /** Rejected sellers with no re-application left. */
  readonly exhausted = new Set<string>();
  /** Sellers whose Market configures no re-apply limit: the standing is unknown (null). */
  readonly noLimit = new Set<string>();
  failing = false;
  /** `identity` refuses the actor (the adapter's `SellerAccountAccessRefused`). */
  refusing = false;
  /** What a re-application answers; a successful one moves the seller to `pending`. */
  reapplyAnswer: 'reapplied' | 'wrong-state' | 'limit' | 'denied' | 'throw' = 'reapplied';
  readonly reapplyCalls: Id<'Seller'>[] = [];

  set(sellerId: Id<'Seller'>, state: AccessState, limitReached = false): void {
    this.states.set(sellerId, state);
    if (limitReached) this.exhausted.add(sellerId);
    else this.exhausted.delete(sellerId);
  }

  reapplyLimitReachedOf(_context: CallContext, sellerId: Id<'Seller'>): Promise<boolean | null> {
    if (this.failing) return Promise.reject(new Error('identity down'));
    if (this.refusing) return Promise.reject(new SellerAccountAccessRefused('refused'));
    if (this.noLimit.has(sellerId)) return Promise.resolve(null);
    return Promise.resolve(
      this.states.get(sellerId) === 'rejected' && this.exhausted.has(sellerId),
    );
  }

  reapply(
    _context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<'reapplied' | 'wrong-state' | 'limit' | 'denied'> {
    this.reapplyCalls.push(sellerId);
    if (this.failing || this.reapplyAnswer === 'throw') {
      return Promise.reject(new Error('identity down'));
    }
    if (this.reapplyAnswer === 'reapplied') this.states.set(sellerId, 'pending');
    return Promise.resolve(this.reapplyAnswer);
  }

  accessOf(_context: CallContext, sellerId: Id<'Seller'>): Promise<AccessState | null> {
    if (this.failing) return Promise.reject(new Error('identity down'));
    if (this.refusing) return Promise.reject(new SellerAccountAccessRefused('refused'));
    return Promise.resolve(this.states.get(sellerId) ?? null);
  }

  /** Every call of the batch read, to prove a page makes one. */
  readonly manyCalls: (readonly Id<'Seller'>[])[] = [];

  accessOfMany(
    _context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, AccessState>> {
    this.manyCalls.push(sellerIds);
    if (this.failing) return Promise.reject(new Error('identity down'));
    return Promise.resolve(
      new Map(
        sellerIds.flatMap((id): [Id<'Seller'>, AccessState][] => {
          const state = this.states.get(id);
          return state === undefined ? [] : [[id, state]];
        }),
      ),
    );
  }
}

/**
 * `identity`'s admin read for the seller list (slice 6b) over a {@link FakeAccess}: the states of
 * `access`, owners set here; `accountsOf` is recorded in `access.manyCalls`, so one call per
 * page is still provable, and fails when `access` does.
 */
export class FakeDirectory implements SellerAccountDirectory {
  readonly owners = new Map<string, { displayName: string | null; email: string }>();
  readonly idCalls: {
    state: AccessState | null;
    before: Id<'Seller'> | null;
    limit: number;
    reapplyLimitReached: boolean | null;
  }[] = [];

  constructor(readonly access: FakeAccess) {}

  accountsOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerAccountEntry>> {
    return this.access.accessOfMany(context, sellerIds).then(
      (states) =>
        new Map(
          [...states].map(([id, state]): [Id<'Seller'>, SellerAccountEntry] => [
            id,
            {
              state,
              reapplyLimitReached: state === 'rejected' && this.access.exhausted.has(id),
              owner: this.owners.get(id) ?? null,
            },
          ]),
        ),
    );
  }

  idsByState(
    _context: CallContext,
    query: {
      state: AccessState | null;
      before: Id<'Seller'> | null;
      limit: number;
      reapplyLimitReached: boolean | null;
    },
  ): Promise<{
    sellerIds: readonly Id<'Seller'>[];
    next: Id<'Seller'> | null;
    counts: SellerStateCounts;
    rejectedLimitReached: number;
  }> {
    this.idCalls.push(query);
    if (this.access.failing) return Promise.reject(new Error('identity down'));
    const counts = { pending: 0, approved: 0, rejected: 0, suspended: 0 };
    for (const state of this.access.states.values()) counts[state] += 1;
    const rejectedLimitReached = [...this.access.states].filter(
      ([id, state]) => state === 'rejected' && this.access.exhausted.has(id),
    ).length;
    const ids = [...this.access.states]
      .filter(
        ([id, state]) =>
          state === query.state &&
          (query.reapplyLimitReached === null ||
            this.access.exhausted.has(id) === query.reapplyLimitReached) &&
          (query.before === null || id < query.before),
      )
      .map(([id]) => id as Id<'Seller'>)
      .sort((a, b) => (a < b ? 1 : -1));
    const page = query.state === null ? [] : ids.slice(0, query.limit);
    const more = ids.length > query.limit;
    return Promise.resolve({
      sellerIds: page,
      next: more ? page[page.length - 1]! : null,
      counts,
      rejectedLimitReached,
    });
  }
}

/** The reviewer notice: programmable answers, every call counted. */
export class FakeNotifier implements ReviewerNotifier {
  answers: (ReviewerNoticeResult | 'throw')[] = [];
  readonly calls: Id<'Seller'>[] = [];

  notify(_context: CallContext, sellerId: Id<'Seller'>): Promise<ReviewerNoticeResult> {
    this.calls.push(sellerId);
    const answer = this.answers.shift() ?? 'sent';
    if (answer === 'throw') return Promise.reject(new Error('identity refused'));
    return Promise.resolve(answer);
  }
}

/** Seals as readable base64 of the canonical JSON; the hash is a SHA-256 over the same bytes. */
export class FakeSealer implements RevisionContentSealer {
  failing = false;
  sealed = 0;

  private hashOf(json: string): ContentHash {
    return `hmac-sha256:${createHash('sha256').update(json).digest('hex')}` as ContentHash;
  }

  seal(_market: MarketContext, _sellerId: Id<'Seller'>, content: BusinessFileContent) {
    if (this.failing) return Promise.reject(new Error('key store down'));
    const json = canonicalContent(content);
    if (!json.ok) return Promise.resolve(err(json.error));
    this.sealed += 1;
    return Promise.resolve(
      ok({
        ciphertext:
          `sealed.${Buffer.from(json.value).toString('base64url')}` as SealedRevisionContent,
        contentHash: this.hashOf(json.value),
      }),
    );
  }

  open(_market: MarketContext, _sellerId: Id<'Seller'>, sealed: SealedRevisionContent) {
    return Promise.resolve(
      parseContent(Buffer.from(sealed.slice('sealed.'.length), 'base64url').toString()),
    );
  }

  hash(_market: MarketContext, _sellerId: Id<'Seller'>, content: BusinessFileContent) {
    const json = canonicalContent(content);
    return Promise.resolve(json.ok ? ok(this.hashOf(json.value)) : err(json.error));
  }
}

/** Seals as a readable tag bound to Market, seller and field: a copy elsewhere does not open. */
export class ReadableCipher implements SellerFileCipher {
  destroyed = new Set<string>();

  seal<F extends SealedField>(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    field: F,
    value: SealedFieldValues[F],
  ): Promise<Result<Sealed<F>, { code: 'subject-key.destroyed' }>> {
    if (this.destroyed.has(sellerId)) {
      return Promise.resolve(err({ code: 'subject-key.destroyed' }));
    }
    const plain =
      typeof value === 'string' ? value : JSON.stringify((value as { fields: object }).fields);
    const body = Buffer.from(plain).toString('base64url');
    return Promise.resolve(ok(`v1.${market.marketId}.${sellerId}.${field}.${body}` as Sealed<F>));
  }

  open<F extends SealedField>(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    field: F,
    sealed: Sealed<F>,
  ): Promise<Result<string, { code: 'subject-key.destroyed' }>> {
    if (this.destroyed.has(sellerId)) {
      return Promise.resolve(err({ code: 'subject-key.destroyed' }));
    }
    const prefix = `v1.${market.marketId}.${sellerId}.${field}.`;
    if (!sealed.startsWith(prefix)) return Promise.reject(new Error('integrity'));
    return Promise.resolve(ok(Buffer.from(sealed.slice(prefix.length), 'base64url').toString()));
  }
}

/** Manual register checks by `(Market, seller, revision)`: recording again replaces (an upsert). */
export class InMemoryReviewChecks implements ReviewCheckRepository, Snapshottable {
  readonly rows = new Map<string, ManualRegisterCheck>();
  /** Checklist ticks by `(Market, seller, revision, item)`. */
  readonly ticks = new Map<string, ChecklistTick>();

  snapshot() {
    const rows = copyMap(this.rows);
    const ticks = copyMap(this.ticks);
    return () => {
      rows();
      ticks();
    };
  }

  findChecklistTicks(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    revisionId: Id<'BusinessFileRevision'>,
  ): Promise<readonly ChecklistTick[]> {
    const prefix = `${market.marketId}|${sellerId}|${revisionId}|`;
    return Promise.resolve(
      [...this.ticks.entries()].filter(([key]) => key.startsWith(prefix)).map(([, tick]) => tick),
    );
  }

  recordChecklistTicks(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    revisionId: Id<'BusinessFileRevision'>,
    ticks: {
      readonly itemIds: readonly Id<'ActivityChecklistItem'>[];
      readonly by: Id<'Account'>;
      readonly at: Temporal.Instant;
    },
  ): Promise<void> {
    for (const itemId of ticks.itemIds) {
      this.ticks.set(`${market.marketId}|${sellerId}|${revisionId}|${itemId}`, {
        itemId,
        recordedByAccountId: ticks.by,
        recordedAt: ticks.at,
      });
    }
    return Promise.resolve();
  }

  findManualRegisterCheck(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    revisionId: Id<'BusinessFileRevision'>,
  ): Promise<ManualRegisterCheck | null> {
    return Promise.resolve(this.rows.get(`${market.marketId}|${sellerId}|${revisionId}`) ?? null);
  }

  recordManualRegisterCheck(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    check: ManualRegisterCheck,
  ): Promise<void> {
    this.rows.set(`${market.marketId}|${sellerId}|${check.revisionId}`, check);
    return Promise.resolve();
  }
}

/** Identifier claims with the keys of data design 3.6: one holder per value, one value per seller. */
export class InMemoryClaims implements IdentifierClaimRepository, Snapshottable {
  readonly rows = new Map<string, { sellerId: Id<'Seller'>; revisionId: string }>();

  snapshot() {
    return copyMap(this.rows);
  }

  take(
    market: MarketContext,
    claim: {
      readonly sellerId: Id<'Seller'>;
      readonly revisionId: Id<'BusinessFileRevision'>;
      readonly index: IdentifierIndexKey;
    },
  ): Promise<ClaimOutcome> {
    const key = `${market.marketId}|${Buffer.from(claim.index).toString('hex')}`;
    const held = this.rows.get(key);
    if (held !== undefined) {
      return Promise.resolve(held.sellerId === claim.sellerId ? 'already-mine' : 'held-by-other');
    }
    const mine = [...this.rows.entries()].some(
      ([k, row]) => k.startsWith(`${market.marketId}|`) && row.sellerId === claim.sellerId,
    );
    if (mine) return Promise.resolve('seller-holds-another');
    this.rows.set(key, { sellerId: claim.sellerId, revisionId: claim.revisionId });
    return Promise.resolve('taken');
  }

  release(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    revisionId: Id<'BusinessFileRevision'>,
  ): Promise<boolean> {
    for (const [key, row] of this.rows) {
      if (
        key.startsWith(`${market.marketId}|`) &&
        row.sellerId === sellerId &&
        row.revisionId === revisionId
      ) {
        this.rows.delete(key);
        return Promise.resolve(true);
      }
    }
    return Promise.resolve(false);
  }

  holderOf(market: MarketContext, index: IdentifierIndexKey): Promise<Id<'Seller'> | null> {
    return Promise.resolve(
      this.rows.get(`${market.marketId}|${Buffer.from(index).toString('hex')}`)?.sellerId ?? null,
    );
  }
}

/** Admin flags, one open per `(Market, seller, code)`. */
export class InMemoryFlags implements AdminFlagRepository, Snapshottable {
  readonly open = new Set<string>();

  snapshot() {
    const copy = new Set(this.open);
    return () => {
      this.open.clear();
      for (const value of copy) this.open.add(value);
    };
  }

  raise(
    market: MarketContext,
    flag: { readonly sellerId: Id<'Seller'>; readonly code: AdminFlagCode },
  ): Promise<'raised' | 'already-open'> {
    const key = `${market.marketId}|${flag.sellerId}|${flag.code}`;
    if (this.open.has(key)) return Promise.resolve('already-open');
    this.open.add(key);
    return Promise.resolve('raised');
  }

  clear(
    market: MarketContext,
    flag: { readonly sellerId: Id<'Seller'>; readonly code: AdminFlagCode },
  ): Promise<void> {
    this.open.delete(`${market.marketId}|${flag.sellerId}|${flag.code}`);
    return Promise.resolve();
  }
}

/**
 * `identity`'s decisions, as the contract answers them: a queue of scripted answers per call
 * (default: decide), the decisions recorded by `basisId`, and a hook that runs during the call
 * (a concurrent handler or job gets in there).
 */
export class FakeDecider implements SellerAccessDecider {
  readonly calls: {
    kind: 'approve' | 'reject';
    sellerId: string;
    basisId: string;
    reason?: string;
  }[] = [];
  readonly recorded: DecisionByBasis[] = [];
  /** The next answers: a refusal code, 'throw' (no answer in time), or 'decide' (the default). */
  readonly script: string[] = [];
  during: (() => Promise<void>) | null = null;
  /** Answers of `decisionsByBasis`: 'throw' makes it fail. */
  byBasisFails = false;
  private next = 0;

  approve(context: CallContext, sellerId: Id<'Seller'>, basisId: Id<'BusinessFileRevision'>) {
    this.calls.push({ kind: 'approve', sellerId, basisId });
    return this.answer(sellerId, basisId, 'approved');
  }

  reject(
    context: CallContext,
    sellerId: Id<'Seller'>,
    reason: string,
    basisId: Id<'BusinessFileRevision'>,
  ) {
    this.calls.push({ kind: 'reject', sellerId, basisId, reason });
    return this.answer(sellerId, basisId, 'rejected');
  }

  decisionsByBasis(
    _context: CallContext,
    items: readonly {
      readonly sellerId: Id<'Seller'>;
      readonly basisId: Id<'BusinessFileRevision'>;
    }[],
  ): Promise<readonly DecisionByBasis[]> {
    if (this.byBasisFails) return Promise.reject(new Error('identity unavailable'));
    return Promise.resolve(
      this.recorded.filter((row) =>
        items.some((item) => item.sellerId === row.sellerId && item.basisId === row.basisId),
      ),
    );
  }

  private async answer(
    sellerId: Id<'Seller'>,
    basisId: Id<'BusinessFileRevision'>,
    kind: 'approved' | 'rejected',
  ): Promise<AccessDecisionAnswer> {
    const step = this.script.shift() ?? 'decide';
    if (step !== 'decide' && step !== 'throw') return { kind: 'refused', code: step };
    const decisionId =
      `0199dddd-0000-7000-8000-${String(++this.next).padStart(12, '0')}` as Id<'AccessDecision'>;
    // identity commits before it answers: a timeout after the commit still leaves the decision.
    this.recorded.push({ sellerId, basisId, decisionId, kind });
    await this.during?.();
    if (step === 'throw') throw new Error('DecisionDeadlineExceeded');
    return { kind: 'decided', decisionId };
  }
}
