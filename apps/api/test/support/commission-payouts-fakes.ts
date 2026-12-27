import type {
  MarketCommissionRepository,
  StoredMarketCommission,
} from '../../src/modules/commission-payouts/application/ports/market-commission.repository';
import type { DisputeDecision } from '../../src/modules/commission-payouts/domain/dispute';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import type { ConsumedStepUp, StepUpProofConsumer } from '../../src/platform/authz';
import { RecordingCpOutbox } from './commission-payouts-dispute-fakes';
import type {
  CursorUpdate,
  PayoutCursor,
  PayoutCursorRepository,
} from '../../src/modules/commission-payouts/application/ports/payout-cursor.repository';
import type { DatedValue } from '../../src/modules/commission-payouts/domain/market-commission';
import type { HoldReason } from '../../src/modules/commission-payouts/domain/payout-hold';
import type {
  EligibilityAnchor,
  EligibilityAnchorRepository,
} from '../../src/modules/commission-payouts/application/ports/eligibility-anchor.repository';
import type {
  PayoutHoldRecord,
  PayoutHoldRepository,
} from '../../src/modules/commission-payouts/application/ports/payout-hold.repository';
import type {
  PayoutTermsOverrideRecord,
  PayoutTermsRepository,
} from '../../src/modules/commission-payouts/application/ports/payout-terms.repository';
import type { PayoutTermsPolicy } from '../../src/modules/commission-payouts/application/ports/payout-terms-policy';
import type {
  CommissionRewardRepository,
  RewardHold,
  RewardSource,
} from '../../src/modules/commission-payouts/application/ports/commission-reward.repository';
import type {
  CommissionReward,
  RewardCloseReason,
  RewardEntry,
  RewardHoldStatus,
} from '../../src/modules/commission-payouts/domain/commission-reward';
import { PayoutTermsResolver } from '../../src/modules/commission-payouts/application/payout-terms-resolver';

// In-memory stand-ins for the package 6b stores, keyed by Market like the real tables (a fake that
// ignored the Market could never show a cross-Market leak). Real behaviour is covered by the
// database tests in test/db.

const key = (market: MarketContext, id: string) => `${market.marketId}:${id}`;

export class MemoryTermsOverrides implements PayoutTermsRepository {
  readonly rows = new Map<string, PayoutTermsOverrideRecord>();
  find(market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.rows.get(key(market, sellerId)) ?? null);
  }
  insert(market: MarketContext, record: PayoutTermsOverrideRecord) {
    if (this.rows.has(key(market, record.sellerId))) return Promise.resolve(false);
    this.rows.set(key(market, record.sellerId), record);
    return Promise.resolve(true);
  }
  replace(market: MarketContext, record: PayoutTermsOverrideRecord, expectedVersion: number) {
    const stored = this.rows.get(key(market, record.sellerId));
    if (stored === undefined || stored.version !== expectedVersion) return Promise.resolve(false);
    this.rows.set(key(market, record.sellerId), record);
    return Promise.resolve(true);
  }
  remove(market: MarketContext, sellerId: Id<'Seller'>, expectedVersion: number) {
    const stored = this.rows.get(key(market, sellerId));
    if (stored === undefined || stored.version !== expectedVersion) return Promise.resolve(false);
    this.rows.delete(key(market, sellerId));
    return Promise.resolve(true);
  }
}

export class MemoryAnchors implements EligibilityAnchorRepository {
  readonly rows = new Map<string, EligibilityAnchor>();
  insertIfAbsent(market: MarketContext, anchor: EligibilityAnchor) {
    if (this.rows.has(key(market, anchor.sellerOrderId))) return Promise.resolve(false);
    this.rows.set(key(market, anchor.sellerOrderId), anchor);
    return Promise.resolve(true);
  }
  find(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    return Promise.resolve(this.rows.get(key(market, sellerOrderId)) ?? null);
  }
  findMany(market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    return Promise.resolve(
      sellerOrderIds.flatMap((id) => {
        const anchor = this.rows.get(key(market, id));
        return anchor === undefined ? [] : [anchor];
      }),
    );
  }
}

/** The payout schedule cursors, keyed by Market. `lock` counts as the row lock (a version bump). */
export class MemoryCursors implements PayoutCursorRepository {
  readonly rows = new Map<string, PayoutCursor>();
  locks = 0;
  /** The sellers locked, in the order the locks were taken. */
  readonly lockLog: Id<'Seller'>[] = [];
  ensure(market: MarketContext, sellerId: Id<'Seller'>, now: Temporal.Instant) {
    if (!this.rows.has(key(market, sellerId))) {
      this.rows.set(key(market, sellerId), {
        sellerId,
        lastSlotAt: now,
        nextSlotAt: null,
        zone: null,
        blockReason: null,
        evaluatedAt: null,
        updatedAt: now,
        version: 1,
      });
    }
    return Promise.resolve();
  }
  lock(market: MarketContext, sellerId: Id<'Seller'>) {
    const row = this.rows.get(key(market, sellerId));
    if (row === undefined) return Promise.resolve(null);
    this.locks += 1;
    this.lockLog.push(sellerId);
    const locked = { ...row, version: row.version + 1 };
    this.rows.set(key(market, sellerId), locked);
    return Promise.resolve(locked);
  }
  find(market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.rows.get(key(market, sellerId)) ?? null);
  }
  save(market: MarketContext, sellerId: Id<'Seller'>, update: CursorUpdate, now: Temporal.Instant) {
    const row = this.rows.get(key(market, sellerId));
    if (row === undefined) return Promise.resolve();
    this.rows.set(key(market, sellerId), { ...row, ...update, updatedAt: now });
    return Promise.resolve();
  }
  listDue(
    market: MarketContext,
    now: Temporal.Instant,
    staleBefore: Temporal.Instant,
    limit: number,
  ) {
    const due = [...this.rows.entries()]
      .filter(([k]) => k.startsWith(`${market.marketId}:`))
      .map(([, row]) => row)
      .filter((row) =>
        row.nextSlotAt !== null
          ? row.nextSlotAt.epochMilliseconds <= now.epochMilliseconds
          : row.evaluatedAt === null ||
            row.evaluatedAt.epochMilliseconds < staleBefore.epochMilliseconds,
      );
    // As the query: the earliest slot first, the unknown ones last.
    const at = (row: (typeof due)[number]) => row.nextSlotAt?.epochMilliseconds ?? Infinity;
    due.sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
    return Promise.resolve(due.slice(0, limit));
  }
  invalidate(market: MarketContext, sellerId: Id<'Seller'>, now: Temporal.Instant) {
    const row = this.rows.get(key(market, sellerId));
    if (row !== undefined) {
      this.rows.set(key(market, sellerId), {
        ...row,
        nextSlotAt: null,
        evaluatedAt: null,
        updatedAt: now,
        version: row.version + 1,
      });
    }
    return Promise.resolve();
  }
}

/** Spends any proof (the tests of the other rules do not care about the step-up). */
export class AllowingStepUp implements StepUpProofConsumer {
  readonly spent: string[] = [];
  /** What each spent proof was given for (`undefined`: the action as a whole). */
  readonly subjects: (string | undefined)[] = [];
  consume(_context: CallContext, actionKey: string, subject?: string) {
    this.spent.push(actionKey);
    this.subjects.push(subject);
    const value: ConsumedStepUp = {
      sessionId: '01990000-0000-7000-8000-000000000061' as Id<'Session'>,
      verifiedAt: Temporal.Instant.fromEpochMilliseconds(0),
    };
    return Promise.resolve(ok(value));
  }
}

export class MemoryHolds implements PayoutHoldRepository {
  readonly rows = new Map<string, PayoutHoldRecord>();
  insertIfAbsent(market: MarketContext, hold: PayoutHoldRecord) {
    // The partial unique index: one system hold per reason, source and scope (admin holds have
    // their own id as source and are not keyed).
    const clash =
      hold.origin === 'system' &&
      [...this.rows.entries()].some(
        ([k, row]) =>
          k.startsWith(`${market.marketId}:`) &&
          row.origin === 'system' &&
          row.reason === hold.reason &&
          row.sourceRef === hold.sourceRef &&
          row.sellerId === hold.sellerId &&
          row.sellerOrderId === hold.sellerOrderId,
      );
    if (clash) return Promise.resolve(false);
    this.rows.set(key(market, hold.id), hold);
    return Promise.resolve(true);
  }
  find(market: MarketContext, holdId: Id<'PayoutHold'>) {
    return Promise.resolve(this.rows.get(key(market, holdId)) ?? null);
  }
  release(
    market: MarketContext,
    holdId: Id<'PayoutHold'>,
    release: Parameters<PayoutHoldRepository['release']>[2],
  ) {
    const hold = this.rows.get(key(market, holdId));
    if (hold === undefined || hold.releasedAt !== null) return Promise.resolve(false);
    this.rows.set(key(market, holdId), {
      ...hold,
      releasedAt: release.releasedAt,
      releasedBy: release.releasedBy,
      releaseReason: release.reason,
    });
    return Promise.resolve(true);
  }
  listBySource(market: MarketContext, reason: HoldReason, sourceRef: string) {
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(
          ([k, row]) =>
            k.startsWith(`${market.marketId}:`) &&
            row.reason === reason &&
            row.sourceRef === sourceRef,
        )
        .map(([, row]) => row),
    );
  }
  releaseBySource(
    market: MarketContext,
    reason: HoldReason,
    sourceRef: string,
    release: Parameters<PayoutHoldRepository['releaseBySource']>[3],
  ) {
    const released: PayoutHoldRecord[] = [];
    for (const [k, row] of this.rows.entries()) {
      if (
        k.startsWith(`${market.marketId}:`) &&
        row.reason === reason &&
        row.sourceRef === sourceRef &&
        row.releasedAt === null
      ) {
        const next = {
          ...row,
          releasedAt: release.releasedAt,
          releasedBy: release.releasedBy,
          releaseReason: release.reason,
        };
        this.rows.set(k, next);
        released.push(next);
      }
    }
    return Promise.resolve(released);
  }
  hasActiveCovering(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    sellerOrderId: Id<'SellerOrder'>,
  ) {
    return Promise.resolve(
      [...this.rows.entries()].some(
        ([k, row]) =>
          k.startsWith(`${market.marketId}:`) &&
          row.sellerId === sellerId &&
          row.releasedAt === null &&
          (row.sellerOrderId === null || row.sellerOrderId === sellerOrderId),
      ),
    );
  }

  countForSellerOrder(market: MarketContext, sellerOrderId: Id<'SellerOrder'>, reason: HoldReason) {
    return Promise.resolve(
      [...this.rows.entries()].filter(
        ([k, row]) =>
          k.startsWith(`${market.marketId}:`) &&
          row.reason === reason &&
          row.sellerOrderId === sellerOrderId,
      ).length,
    );
  }
  listForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    options: { readonly activeOnly: boolean; readonly limit: number },
  ) {
    const mine = [...this.rows.entries()]
      .filter(([k, row]) => k.startsWith(`${market.marketId}:`) && row.sellerId === sellerId)
      .map(([, row]) => row);
    // Every active hold, then the released ones up to the limit (like the SQL).
    const active = mine.filter((row) => row.releasedAt === null);
    return Promise.resolve(
      options.activeOnly
        ? active
        : [...active, ...mine.filter((row) => row.releasedAt !== null).slice(0, options.limit)],
    );
  }
}

/** The package 6b dependencies on in-memory stores and the given Market policy. */
/** The lost-chargeback decisions the payout anchor reads (the dispute store's own fake is fuller). */
export class MemoryDisputeDecisions {
  readonly decisions: DisputeDecision[] = [];
  decisionsForSeller(_market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.decisions.filter((d) => d.sellerId === sellerId));
  }
}

/** The commission rewards of every Market; a lock is nothing here (test/db covers them). */
export class MemoryRewards implements CommissionRewardRepository {
  readonly sources = new Map<string, RewardCloseReason | null>();
  readonly rewards = new Map<string, { market: string; reward: CommissionReward }>();
  readonly holds = new Map<string, RewardHold>();
  readonly entries: { market: string; entry: RewardEntry }[] = [];

  private rewardsIn(market: MarketContext): CommissionReward[] {
    return [...this.rewards.values()]
      .filter((row) => row.market === market.marketId)
      .map((row) => row.reward);
  }
  private change(id: string, change: Partial<CommissionReward>) {
    const row = this.rewards.get(id)!;
    this.rewards.set(id, { ...row, reward: { ...row.reward, ...change } });
  }
  lockSource(market: MarketContext, source: RewardSource) {
    const at = key(market, source.id);
    if (!this.sources.has(at)) this.sources.set(at, null);
    return Promise.resolve({ closed: this.sources.get(at) !== null });
  }
  closeSource(market: MarketContext, source: RewardSource, reason: RewardCloseReason) {
    this.sources.set(key(market, source.id), reason);
    return Promise.resolve();
  }
  bySource(market: MarketContext, source: RewardSource) {
    return Promise.resolve(this.rewardsIn(market).filter((one) => one.sourceId === source.id));
  }
  ofSeller(market: MarketContext, sellerId: Id<'Seller'>, kind: string, ids: readonly Id[]) {
    return Promise.resolve(
      this.rewardsIn(market).filter(
        (one) => one.sellerId === sellerId && one.sourceKind === kind && ids.includes(one.sourceId),
      ),
    );
  }
  lockRates() {
    return Promise.resolve();
  }
  lastRateEnd(market: MarketContext, sellerId: Id<'Seller'>) {
    const ends = this.rewardsIn(market)
      .filter((one) => one.sellerId === sellerId && one.kind === 'RATE' && one.cancelledAt === null)
      .map((one) => one.endsAt)
      .sort((a, b) => Temporal.Instant.compare(a, b));
    return Promise.resolve(ends.at(-1) ?? null);
  }
  insert(market: MarketContext, rewards: readonly CommissionReward[]) {
    for (const reward of rewards) {
      this.rewards.set(reward.id, { market: market.marketId, reward });
    }
    return Promise.resolve();
  }
  cancel(
    _market: MarketContext,
    rewardIds: readonly Id<'CommissionReward'>[],
    now: Temporal.Instant,
  ) {
    for (const id of rewardIds) this.change(id, { cancelledAt: now });
    return Promise.resolve();
  }
  liveOf(market: MarketContext, sellerIds: readonly Id<'Seller'>[], now: Temporal.Instant) {
    return Promise.resolve(
      this.rewardsIn(market).filter(
        (one) =>
          sellerIds.includes(one.sellerId) &&
          one.cancelledAt === null &&
          Temporal.Instant.compare(one.startsAt, now) <= 0 &&
          Temporal.Instant.compare(now, one.endsAt) < 0,
      ),
    );
  }
  lock(market: MarketContext, rewardIds: readonly Id<'CommissionReward'>[]) {
    return Promise.resolve(this.rewardsIn(market).filter((one) => rewardIds.includes(one.id)));
  }
  openHolds(
    market: MarketContext,
    holds: readonly Pick<RewardHold, 'sellerOrderId' | 'sellerId' | 'orderId'>[],
    now: Temporal.Instant,
  ) {
    const fresh = holds.filter((one) => !this.holds.has(key(market, one.sellerOrderId)));
    for (const { sellerOrderId, sellerId, orderId } of fresh) {
      const hold = { sellerOrderId, sellerId, orderId, status: 'HELD' as const, heldAt: now };
      this.holds.set(key(market, sellerOrderId), hold);
    }
    return Promise.resolve(fresh.length === holds.length);
  }
  lockHolds(market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    return Promise.resolve(sellerOrderIds.flatMap((id) => this.holds.get(key(market, id)) ?? []));
  }
  holdsOf(market: MarketContext, orderId: Id<'Order'>) {
    return Promise.resolve(
      [...this.holds]
        .filter(([at, one]) => at === key(market, one.sellerOrderId) && one.orderId === orderId)
        .map(([, one]) => one),
    );
  }
  settleHold(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    status: Exclude<RewardHoldStatus, 'HELD'>,
  ) {
    const at = key(market, sellerOrderId);
    this.holds.set(at, { ...this.holds.get(at)!, status });
    return Promise.resolve();
  }
  ordersStillHeld(
    market: MarketContext,
    query: { before: Temporal.Instant; after: Id<'Order'> | null; limit: number },
  ) {
    const orders = [...this.holds]
      .filter(
        ([at, one]) =>
          at === key(market, one.sellerOrderId) &&
          one.status === 'HELD' &&
          Temporal.Instant.compare(one.heldAt, query.before) < 0 &&
          (query.after === null || one.orderId > query.after),
      )
      .map(([, one]) => one.orderId);
    return Promise.resolve([...new Set(orders)].sort().slice(0, query.limit));
  }
  entriesOf(market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    return Promise.resolve(
      this.entries
        .filter(
          (row) =>
            row.market === market.marketId && sellerOrderIds.includes(row.entry.sellerOrderId),
        )
        .map((row) => row.entry),
    );
  }
  move(market: MarketContext, entries: readonly RewardEntry[]) {
    for (const entry of entries) {
      this.entries.push({ market: market.marketId, entry });
      const { takenMinor } = this.rewards.get(entry.rewardId)!.reward;
      this.change(entry.rewardId, {
        takenMinor: takenMinor + (entry.kind === 'HOLD' ? entry.amount : -entry.amount),
      });
    }
    return Promise.resolve();
  }
}

/** The Market's dated commission values: empty until a test puts a version in. */
export class MemoryMarketCommission implements Pick<
  MarketCommissionRepository,
  'versions' | 'disputeLeadDays'
> {
  stored: StoredMarketCommission = { generalRate: [], exclusiveRule: [] };
  leadDays: readonly DatedValue<number>[] = [];

  versions(): Promise<StoredMarketCommission> {
    return Promise.resolve(this.stored);
  }
  disputeLeadDays(): Promise<readonly DatedValue<number>[]> {
    return Promise.resolve(this.leadDays);
  }
}

export function payoutStores(policy: PayoutTermsPolicy) {
  const termsOverrides = new MemoryTermsOverrides();
  return {
    termsOverrides,
    terms: new PayoutTermsResolver(policy, termsOverrides),
    anchors: new MemoryAnchors(),
    holds: new MemoryHolds(),
    disputes: new MemoryDisputeDecisions(),
    cursors: new MemoryCursors(),
    rewards: new MemoryRewards(),
    outbox: new RecordingCpOutbox(),
    stepUp: new AllowingStepUp(),
  };
}
