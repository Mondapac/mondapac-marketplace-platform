import type {
  CategoryDifferences,
  CategoryPath,
} from '../../src/modules/commission-payouts/domain/category-difference';
import type { OfferCategoryRepository } from '../../src/modules/commission-payouts/application/ports/offer-category.repository';
import type {
  CategoryMove,
  OfferCategory,
} from '../../src/modules/commission-payouts/domain/offer-category';
import type {
  CommissionCategories,
  CommissionCategoryNode,
  CommissionOffer,
} from '../../src/modules/commission-payouts/application/ports/commission-categories';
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
import type { SellerSettingRepository } from '../../src/modules/commission-payouts/application/ports/seller-setting.repository';
import {
  PAYOUT_SETTINGS,
  type DatedPayoutNumbers,
} from '../../src/modules/commission-payouts/domain/payout-settings';
import {
  SELLER_RATE_SETTING,
  type SellerSetting,
  type SellerSettingVersion,
} from '../../src/modules/commission-payouts/domain/seller-setting';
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

type SellerVersion = SellerSettingVersion & { readonly marketId: string };

/** The sellers' own dated values in memory, by Market; the table's checks are in the database tests. */
export class MemorySellerSettings implements SellerSettingRepository {
  rows: SellerVersion[] = [];
  readonly starts = new Set<string>();
  /** Thrown by the next write, as the database would. */
  refusal: Error | null = null;
  #next = 0;

  /** Values in force from always, or from an instant on, as a test needs them. */
  put(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    numbers: Partial<Record<SellerSetting, number | null>>,
    startsAt: Temporal.Instant | null = null,
  ) {
    for (const [setting, number] of Object.entries(numbers) as [SellerSetting, number | null][]) {
      const last = this.#of(market, sellerId)
        .filter((row) => row.setting === setting && row.cancelled === null)
        .at(-1);
      if (startsAt !== null && last === undefined) this.put(market, sellerId, { [setting]: null });
      const follows = this.#of(market, sellerId)
        .filter((row) => row.setting === setting && row.cancelled === null)
        .at(-1);
      this.#next += 1;
      this.rows.push({
        marketId: market.marketId,
        id: `01990000-0000-7000-8000-${String(this.#next).padStart(12, '0')}` as Id<'SellerSettingVersion'>,
        ...{ sellerId, setting, number, startsAt },
        noticeHours: startsAt === null ? null : 0,
        supersedesId: startsAt === null ? null : follows!.id,
        createdAt: startsAt ?? Temporal.Instant.fromEpochMilliseconds(0),
        ...{ scheduledBy: null, reason: null, cancelled: null },
      });
    }
  }

  #of(market: MarketContext, sellerId: Id<'Seller'>) {
    return this.rows.filter((row) => row.marketId === market.marketId && row.sellerId === sellerId);
  }
  numbersOf(market: MarketContext, sellerId: Id<'Seller'>) {
    const live = this.#of(market, sellerId).filter(({ cancelled }) => cancelled === null);
    return Promise.resolve(
      Object.fromEntries(
        PAYOUT_SETTINGS.map((setting) => [
          setting,
          live
            .filter((row) => row.setting === setting)
            .map(({ startsAt, number }) => ({ startsAt, value: number })),
        ]),
      ) as unknown as DatedPayoutNumbers<number | null>,
    );
  }
  ratesOf(market: MarketContext, sellerIds: readonly Id<'Seller'>[] | null) {
    const rates = new Map<Id<'Seller'>, DatedValue<number | null>[]>();
    for (const sellerId of sellerIds ?? new Set(this.rows.map((row) => row.sellerId))) {
      const live = this.#of(market, sellerId).filter(
        ({ setting, cancelled }) => setting === SELLER_RATE_SETTING && cancelled === null,
      );
      if (live.length === 0) continue;
      rates.set(
        sellerId,
        live.map(({ startsAt, number }) => ({ startsAt, value: number })),
      );
    }
    return Promise.resolve(rates);
  }
  live(market: MarketContext, sellerId: Id<'Seller'>, settings: readonly SellerSetting[]) {
    return Promise.resolve(
      this.#of(market, sellerId).filter(
        ({ setting, cancelled }) => cancelled === null && settings.includes(setting),
      ),
    );
  }
  history(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    settings: readonly SellerSetting[],
    limit: number,
  ) {
    const decided = this.#of(market, sellerId).filter(
      ({ setting, startsAt }) => startsAt !== null && settings.includes(setting),
    );
    return Promise.resolve(decided.reverse().slice(0, limit));
  }
  find(market: MarketContext, id: Id<'SellerSettingVersion'>) {
    return Promise.resolve(
      this.rows.find((row) => row.marketId === market.marketId && row.id === id) ?? null,
    );
  }
  add(market: MarketContext, versions: readonly SellerSettingVersion[]) {
    if (this.refusal !== null) return Promise.reject(this.refusal);
    this.rows.push(...versions.map((version) => ({ ...version, marketId: market.marketId })));
    return Promise.resolve();
  }
  cancel(
    market: MarketContext,
    id: Id<'SellerSettingVersion'>,
    cancelled: NonNullable<SellerSettingVersion['cancelled']>,
  ) {
    if (this.refusal !== null) return Promise.reject(this.refusal);
    const row = this.rows.find((other) => other.marketId === market.marketId && other.id === id);
    if (row === undefined || row.cancelled !== null) return Promise.resolve(false);
    this.rows = this.rows.map((other) => (other === row ? { ...row, cancelled } : other));
    return Promise.resolve(true);
  }
  startedUnrecorded(market: MarketContext, now: Temporal.Instant, limit: number) {
    const started = this.rows.filter(
      ({ marketId, id, startsAt, cancelled }) =>
        marketId === market.marketId &&
        startsAt !== null &&
        cancelled === null &&
        !this.starts.has(id) &&
        Temporal.Instant.compare(startsAt, now) <= 0,
    );
    return Promise.resolve(started.slice(0, limit));
  }
  recordStart(_market: MarketContext, id: Id<'SellerSettingVersion'>) {
    const first = !this.starts.has(id);
    this.starts.add(id);
    return Promise.resolve(first);
  }
  recent(market: MarketContext, since: Temporal.Instant) {
    const late = (at: Temporal.Instant) => Temporal.Instant.compare(at, since) >= 0;
    return Promise.resolve(
      this.rows.filter(
        ({ marketId, startsAt, cancelled }) =>
          marketId === market.marketId &&
          startsAt !== null &&
          (cancelled === null ? late(startsAt) : late(cancelled.at)),
      ),
    );
  }
  waiting(market: MarketContext, setting: SellerSetting, now: Temporal.Instant) {
    return Promise.resolve(
      this.rows
        .filter(
          (row) =>
            row.marketId === market.marketId &&
            row.setting === setting &&
            row.cancelled === null &&
            row.startsAt !== null &&
            Temporal.Instant.compare(row.startsAt, now) > 0,
        )
        .sort((a, b) => a.sellerId.localeCompare(b.sellerId))
        .map((version) => ({
          version,
          before: this.rows.find(({ id }) => id === version.supersedesId)?.number ?? null,
        })),
    );
  }

  async havingOwn(market: MarketContext, setting: SellerSetting, at: Temporal.Instant) {
    const until = this.rows.filter(
      (row) => row.startsAt === null || Temporal.Instant.compare(row.startsAt, at) <= 0,
    );
    const now = new MemorySellerSettings();
    now.rows = until;
    return now.keepingOwn(market, setting, at);
  }

  keepingOwn(market: MarketContext, setting: SellerSetting, at: Temporal.Instant) {
    const sellers = new Set(
      this.rows.filter(({ marketId }) => marketId === market.marketId).map((row) => row.sellerId),
    );
    const keeps = [...sellers].filter((sellerId) => {
      const live = this.#of(market, sellerId).filter(
        (row) => row.setting === setting && row.cancelled === null,
      );
      const then = live
        .filter(({ startsAt }) => startsAt === null || Temporal.Instant.compare(startsAt, at) <= 0)
        .at(-1);
      const later = live.filter(
        ({ startsAt }) => startsAt !== null && Temporal.Instant.compare(startsAt, at) > 0,
      );
      return typeof then?.number === 'number' && later.every(({ number }) => number !== null);
    });
    return Promise.resolve(new Set(keeps));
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
  hold(market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.rows.has(key(market, sellerId)));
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
  lookAgainAt(
    market: MarketContext,
    sellerId: Id<'Seller'> | null,
    startsAt: Temporal.Instant,
    now: Temporal.Instant,
  ) {
    for (const [at, row] of this.rows) {
      if (!at.startsWith(`${market.marketId}:`)) continue;
      if (sellerId !== null && row.sellerId !== sellerId) continue;
      const isLater =
        row.nextSlotAt !== null && Temporal.Instant.compare(row.nextSlotAt, startsAt) > 0;
      this.rows.set(at, {
        ...row,
        nextSlotAt: isLater ? startsAt : row.nextSlotAt,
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

/** The Market's dated commission and payout values: empty until a test puts a version in. */
export class MemoryMarketCommission implements Pick<
  MarketCommissionRepository,
  'versions' | 'payoutNumbers' | 'disputeLeadDays' | 'categoryDifferences'
> {
  stored: StoredMarketCommission = { generalRate: [], exclusiveRule: [] };
  payout: Partial<Record<keyof DatedPayoutNumbers<number>, readonly DatedValue<number>[]>> = {};
  leadDays: readonly DatedValue<number>[] = [];
  differences: CategoryDifferences = new Map();

  payoutNumbers() {
    return Promise.resolve(
      Object.fromEntries(
        PAYOUT_SETTINGS.map((setting) => [setting, this.payout[setting] ?? []]),
      ) as unknown as DatedPayoutNumbers<number>,
    );
  }

  versions(): Promise<StoredMarketCommission> {
    return Promise.resolve(this.stored);
  }
  categoryDifferences(): Promise<CategoryDifferences> {
    return Promise.resolve(this.differences);
  }
  disputeLeadDays(): Promise<readonly DatedValue<number>[]> {
    return Promise.resolve(this.leadDays);
  }
}

/** What Offers pay by, and the changes sellers were told of, for one Market. */
export class MemoryOfferCategories implements OfferCategoryRepository {
  readonly rows = new Map<Id<'Offer'>, OfferCategory>();
  moves: CategoryMove[] = [];

  of(_market: MarketContext, offerIds: readonly Id<'Offer'>[]) {
    return Promise.resolve(new Map([...this.rows].filter(([id]) => offerIds.includes(id))));
  }
  between(_market: MarketContext, after: Id<'Offer'> | null, upTo: Id<'Offer'> | null) {
    return Promise.resolve(
      [...this.rows.keys()].filter(
        (id) => (after === null || id > after) && (upTo === null || id <= upTo),
      ),
    );
  }
  replace(_market: MarketContext, offers: readonly OfferCategory[]) {
    for (const offer of offers) this.rows.set(offer.offerId, offer);
    return Promise.resolve();
  }
  remove(_market: MarketContext, offerIds: readonly Id<'Offer'>[]) {
    for (const id of offerIds) this.rows.delete(id);
    return Promise.resolve();
  }
  clear() {
    const { size } = this.rows;
    this.rows.clear();
    return Promise.resolve(size);
  }
  addMove(_market: MarketContext, move: CategoryMove) {
    this.moves.push(move);
    return Promise.resolve();
  }
  withoutOffers(_market: MarketContext, after: Temporal.Instant) {
    const waited = new Set([...this.rows.values()].map(({ move }) => move?.id));
    return Promise.resolve(
      this.moves
        .filter(({ id, startsAt, cancelled }) => {
          const waits = Temporal.Instant.compare(startsAt, after) > 0;
          return waits && cancelled === null && !waited.has(id);
        })
        .map(({ id, beforeBps, products }) => ({ id, beforeBps, products })),
    );
  }
  cancelMove(
    _market: MarketContext,
    id: Id<'CategoryMove'>,
    cancelled: NonNullable<CategoryMove['cancelled']>,
  ) {
    this.moves = this.moves.map((move) => (move.id === id ? { ...move, cancelled } : move));
    return Promise.resolve();
  }
  waitingMoves(_market: MarketContext, after: Temporal.Instant) {
    return Promise.resolve(
      this.moves.filter(({ startsAt }) => Temporal.Instant.compare(startsAt, after) > 0),
    );
  }
}

/** The categories of each Offer, nearest first, and the whole tree; `down`: catalog cannot answer. */
export class FakeCommissionCategories implements CommissionCategories {
  readonly paths = new Map<Id<'Offer'>, CategoryPath>();
  nodes: readonly CommissionCategoryNode[] = [];
  /** The Offers of the Market as the job reads them, with `pageSize` on a page. */
  offers: CommissionOffer[] = [];
  pageSize = 200;
  down = false;
  /** The Offers of each call. */
  readonly asked: (readonly Id<'Offer'>[])[] = [];

  pathsOf(_context: CallContext, offerIds: readonly Id<'Offer'>[]) {
    this.asked.push(offerIds);
    if (this.down) return Promise.reject(new Error('catalog down'));
    return Promise.resolve(
      new Map([...this.paths].filter(([offerId]) => offerIds.includes(offerId))),
    );
  }
  all() {
    if (this.down) return Promise.reject(new Error('catalog down'));
    return Promise.resolve(this.nodes);
  }
  offersAfter(_context: CallContext, after: Id<'Offer'> | null) {
    if (this.down) return Promise.reject(new Error('catalog down'));
    const rest = this.offers
      .filter(({ offerId }) => after === null || offerId > after)
      .sort((a, b) => (a.offerId < b.offerId ? -1 : 1));
    const offers = rest.slice(0, this.pageSize);
    return Promise.resolve({
      offers,
      next: rest.length > this.pageSize ? offers.at(-1)!.offerId : null,
    });
  }
}

export function payoutStores(policy: PayoutTermsPolicy) {
  const sellerSettings = new MemorySellerSettings();
  const marketNumbers = new MemoryMarketCommission();
  return {
    sellerSettings,
    marketNumbers,
    terms: new PayoutTermsResolver(policy, marketNumbers, sellerSettings),
    anchors: new MemoryAnchors(),
    holds: new MemoryHolds(),
    disputes: new MemoryDisputeDecisions(),
    cursors: new MemoryCursors(),
    rewards: new MemoryRewards(),
    outbox: new RecordingCpOutbox(),
    stepUp: new AllowingStepUp(),
    categories: new FakeCommissionCategories(),
    offerCategories: new MemoryOfferCategories(),
  };
}
