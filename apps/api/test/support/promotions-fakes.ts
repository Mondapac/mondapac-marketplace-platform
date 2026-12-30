import type {
  FreeDeliveryArea,
  FreeDeliveryTargets,
} from '../../src/modules/promotions/application/ports/free-delivery-targets';
import { MemoryAccountSources } from './account-sources-fake';
import { createHash } from 'node:crypto';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Id,
  MarketContext,
  Money,
  Result,
  TimeSpan,
} from '@mondapac/shared-kernel';
import type { ConsumedStepUp, StepUpProofConsumer, StepUpRefusal } from '../../src/platform/authz';
import type {
  CatalogGroups,
  GoodsGroups,
} from '../../src/modules/promotions/application/ports/goods-groups';
import type { NameClaimCheck } from '../../src/modules/promotions/application/ports/name-claim-check';
import type { BuyerUse } from '../../src/modules/promotions/domain/person-worth';
import {
  COUNTED_APOLOGY_STATUSES,
  type ApologyRecord,
} from '../../src/modules/promotions/domain/apology';
import type {
  ApologyOrderFacts,
  ApologyOrders,
} from '../../src/modules/promotions/application/ports/apology-orders';
import type {
  ApologyDecision,
  ApologyRepository,
} from '../../src/modules/promotions/application/ports/apology.repository';
import type {
  GiftCouponRepository,
  GiftDecision,
} from '../../src/modules/promotions/application/ports/gift-coupon.repository';
import type { GiftCouponRecord } from '../../src/modules/promotions/domain/gift-coupon';
import type { PromotionApprovalRecord } from '../../src/modules/promotions/domain/person-worth';
import type { PromotionApprovalRepository } from '../../src/modules/promotions/application/ports/promotion-approval.repository';
import type { BatchCodeCrypto } from '../../src/modules/promotions/application/ports/batch-code-crypto';
import type {
  CouponGrantFilter,
  CouponGrantWindow,
  CouponListReader,
  GeneratedCodes,
} from '../../src/modules/promotions/application/ports/coupon-list.reader';
import type { CouponRepository } from '../../src/modules/promotions/application/ports/coupon.repository';
import type { CustomerAccounts } from '../../src/modules/promotions/application/ports/customer-accounts';
import type { SettledAdmins } from '../../src/modules/promotions/application/ports/settled-admins';
import type { SavedCodeRepository } from '../../src/modules/promotions/application/ports/saved-code.repository';
import type { CodeTryCounters } from '../../src/modules/promotions/contracts/code-tries';
import type { SavedCode, SavedCodeRecord } from '../../src/modules/promotions/domain/saved-code';
import type { CouponRecord } from '../../src/modules/promotions/domain/coupon';
import type { ReviewRejection } from '../../src/modules/promotions/domain/review-rejection';
import type {
  BatchCodeCount,
  BatchCodeLimits,
  BatchCodeRecord,
  BatchCodeRepository,
} from '../../src/modules/promotions/application/ports/batch-code.repository';
import type {
  CreditCursor,
  CreditRepository,
  ReferralCodeRecord,
  ReferralDecision,
  ReferralRepository,
} from '../../src/modules/promotions/application/ports/credit.repository';
import type {
  ReferralListFilter,
  ReferralListReader,
  ReferralListWindow,
} from '../../src/modules/promotions/application/ports/referral-list.reader';
import type {
  InvitePoints,
  InvitePointsNow,
} from '../../src/modules/promotions/application/ports/invite-points';
import type {
  ReferralPointsRecord,
  ReferralPointsRepository,
} from '../../src/modules/promotions/application/ports/referral-points.repository';
import type { ReferralTermsRepository } from '../../src/modules/promotions/application/ports/referral-terms.repository';
import type { ReferralTermsRecord } from '../../src/modules/promotions/domain/referral-terms';
import type {
  CustomerOrderHistory,
  Known,
  StoreFollows,
  CustomerGroupMembership,
  ExclusiveCustomers,
} from '../../src/modules/promotions/application/ports/customer-facts';
import type {
  DeliveredOrderFacts,
  DeliveredSellerOrderFacts,
} from '../../src/modules/promotions/application/ports/order-facts';
import type { ReferralSignals } from '../../src/modules/promotions/application/ports/referral-signals';
import type {
  WalletCredit,
  WalletTakeBack,
  WalletCreditFailure,
} from '../../src/modules/promotions/application/ports/wallet-credit';
import type {
  CreditKind,
  CreditRecord,
  ReferralFinding,
  ReferralMatches,
  ReferralRecord,
  ReferralStatus,
  ClawbackRecord,
} from '../../src/modules/promotions/domain/credit';
import { PROMOTIONS_EVENTS } from '../../src/modules/promotions/domain/events';
import { RecordingModuleOutbox } from './recording-module-outbox';
import type { FlashSales } from '../../src/modules/promotions/application/ports/flash-sales';
import type {
  MarketSettingRecord,
  MarketSettingRepository,
} from '../../src/modules/promotions/application/ports/market-setting.repository';
import type {
  OptInRecord,
  OptInRepository,
} from '../../src/modules/promotions/application/ports/opt-in.repository';
import type { PriceHistory } from '../../src/modules/promotions/application/ports/price-history';
import type { WasPriceRules } from '../../src/modules/promotions/application/ports/was-price-rules';
import type { WasPriceRule } from '../../src/modules/promotions/domain/was-price';
import type { ProductNames } from '../../src/modules/promotions/application/ports/product-names';
import type { SellerCatalogue } from '../../src/modules/promotions/application/ports/seller-catalogue';
import type { SellerCommission } from '../../src/modules/promotions/application/ports/seller-commission';
import {
  LockContendedError,
  type CriterionCounts,
  type LiveScope,
  type PromotionFilter,
  type PromotionRepository,
  type PromotionSearch,
  type StatusCriterion,
  type UsageRecord,
} from '../../src/modules/promotions/application/ports/promotion.repository';
import type {
  FirstOrderSettings,
  PromotionsPolicy,
} from '../../src/modules/promotions/application/ports/promotions-policy';
import type {
  ReviewEntry,
  ReviewSearch,
  ReviewStatus,
  ReviewQueueRepository,
} from '../../src/modules/promotions/application/ports/review-queue.repository';
import type { PayoutAnchors } from '../../src/modules/promotions/application/ports/payout-anchors';
import type { SellerCashbackLedger } from '../../src/modules/promotions/application/ports/seller-cashback-ledger';
import type { SellerActivity } from '../../src/modules/promotions/application/ports/seller-activity';
import type {
  FirstOrderSettingsRepository,
  FreeShippingModeRecord,
  FreeShippingModeRepository,
  SellerShippingThresholdRecord,
  ShippingThresholdRecord,
  ShippingThresholdRepository,
} from '../../src/modules/promotions/application/ports/settings.repository';
import {
  codeKindOf,
  discountCostOf,
  type DiscountCostGroup,
} from '../../src/modules/promotions/domain/discount-cost';
import { displayStatusOf } from '../../src/modules/promotions/domain/display-status';
import {
  RedemptionTakenError,
  type RedemptionRepository,
  type UsageCursor,
  type UsageDelta,
} from '../../src/modules/promotions/application/ports/redemption.repository';
import type {
  RedemptionRecord,
  RedemptionSellerShare,
  ReleaseReason,
} from '../../src/modules/promotions/domain/redemption';
import {
  CODE_TYPES,
  PROMOTION_TAX_TOPICS,
  type PromotionRecord,
} from '../../src/modules/promotions/domain/promotion';
import { isOpenAt } from '../../src/modules/promotions/domain/promotion-hours';
import { UNIT_SALE_TYPES } from '../../src/modules/promotions/domain/was-price';

// The promotions tables in memory, with the rules the tables enforce: a Market-unique code, one
// open review per promotion, a zeroed usage row beside every promotion. One instance per Market
// under test, so no key carries the Market.

export class MemoryPromotions implements PromotionRepository {
  readonly records = new Map<Id<'Promotion'>, PromotionRecord>();
  readonly usage = new Map<Id<'Promotion'>, UsageRecord>();
  /** The promotions read with the row lock, in order. */
  readonly locked: Id<'Promotion'>[] = [];
  /** The scope of the last `listLive`. */
  lastScope: LiveScope | null = null;

  insert(_market: MarketContext, record: PromotionRecord) {
    const taken = [...this.records.values()].some(
      (other) =>
        (record.code !== null && other.code === record.code) ||
        (record.systemPurpose != null && other.systemPurpose === record.systemPurpose),
    );
    if (taken) {
      return Promise.resolve('duplicate-code' as const);
    }
    this.records.set(record.id, record);
    this.usage.set(record.id, {
      usesCount: 0,
      spentMinor: 0n,
      sellerShareMinor: 0n,
      platformShareMinor: 0n,
    });
    return Promise.resolve('inserted' as const);
  }
  update(_market: MarketContext, record: PromotionRecord) {
    this.records.set(record.id, record);
    return Promise.resolve();
  }
  find(_market: MarketContext, id: Id<'Promotion'>) {
    return Promise.resolve(this.records.get(id) ?? null);
  }
  findByCode(_market: MarketContext, code: string) {
    return Promise.resolve([...this.records.values()].find((r) => r.code === code) ?? null);
  }
  findByPurpose(_market: MarketContext, purpose: PromotionRecord['systemPurpose']) {
    return Promise.resolve(
      [...this.records.values()].find((r) => r.systemPurpose === purpose) ?? null,
    );
  }
  /** What a second admin approved, as the store reads it from the approvals. */
  approved: (id: Id<'Promotion'>) => boolean = () => false;
  listGivenAlone(_market: MarketContext, madeBy: Id<'Account'>, since: Temporal.Instant) {
    const recent = (at: Temporal.Instant | null) =>
      at === null || Temporal.Instant.compare(at, since) >= 0;
    return Promise.resolve(
      [...this.records.values()].filter(
        (r) =>
          r.createdByAccountId === madeBy &&
          r.ownerSellerId === null &&
          r.systemPurpose == null &&
          !r.testMode &&
          (r.status === 'ACTIVE' || r.status === 'PAUSED') &&
          !this.approved(r.id) &&
          (CODE_TYPES.includes(r.type) || r.segmentKind === 'MANUAL_GROUP') &&
          (recent(r.endsAt) || recent(r.updatedAt)),
      ),
    );
  }
  /** Set to make the row lock give up, as the database one does under heavy contention. */
  contended = false;
  findForUpdate(_market: MarketContext, id: Id<'Promotion'>) {
    if (this.contended) return Promise.reject(new LockContendedError('promotions.promotion'));
    this.locked.push(id);
    return Promise.resolve(this.records.get(id) ?? null);
  }
  findMany(_market: MarketContext, ids: readonly Id<'Promotion'>[]) {
    return Promise.resolve(ids.flatMap((id) => this.records.get(id) ?? []));
  }
  codesEndingBetween(_market: MarketContext, from: Temporal.Instant, to: Temporal.Instant) {
    return Promise.resolve(
      [...this.records.values()]
        .filter((r) => r.status === 'ACTIVE' && !r.testMode)
        .filter((r) => ['CART_CODE', 'BATCH_CODE'].includes(r.type))
        .filter(
          ({ endsAt }) =>
            endsAt !== null &&
            endsAt.epochMilliseconds >= from.epochMilliseconds &&
            endsAt.epochMilliseconds < to.epochMilliseconds,
        )
        .map((r) => r.id),
    );
  }
  list(_market: MarketContext, filter: PromotionFilter) {
    return Promise.resolve(
      [...this.records.values()]
        .filter((r) => filter.status === undefined || r.status === filter.status)
        .filter(
          (r) => filter.ownerSellerId === undefined || r.ownerSellerId === filter.ownerSellerId,
        )
        .sort((a, b) => b.createdAt.epochMilliseconds - a.createdAt.epochMilliseconds)
        .slice(0, filter.limit),
    );
  }
  private matches(
    search: PromotionSearch,
    now: Temporal.Instant,
    criterion: StatusCriterion | null,
  ) {
    return (r: PromotionRecord) => {
      const text = search.text?.toLowerCase() ?? null;
      if (
        text !== null &&
        !r.name.toLowerCase().includes(text) &&
        !(r.code ?? '').startsWith(text.toUpperCase())
      ) {
        return false;
      }
      if (search.ownerSellerId !== undefined && r.ownerSellerId !== search.ownerSellerId) {
        return false;
      }
      if (search.types.length > 0 && !search.types.includes(r.type)) return false;
      if (search.owner === 'PLATFORM' && r.ownerSellerId !== null) return false;
      if (search.owner === 'SELLER' && r.ownerSellerId === null) return false;
      if (search.funding !== null && r.funding !== search.funding) return false;
      if (search.onlyIds != null && !search.onlyIds.includes(r.id)) return false;
      return [criterion, search.shown ?? null].every(
        (one) => one === null || this.shows(search, now, one, r),
      );
    };
  }
  private shows(
    search: PromotionSearch,
    now: Temporal.Instant,
    criterion: StatusCriterion,
    r: PromotionRecord,
  ): boolean {
    if (criterion === 'NEEDS_REVIEW') return search.reviewPromotionIds.includes(r.id);
    const shown = displayStatusOf(
      {
        type: r.type,
        status: r.status,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        budgetMinor: r.budgetMinor,
        spentMinor: this.usage.get(r.id)?.spentMinor ?? 0n,
      },
      now,
    );
    return (
      shown === criterion ||
      (search.hideBudget && criterion === 'ACTIVE' && shown === 'BUDGET_USED_UP')
    );
  }
  listSaleRuns(_market: MarketContext, scope: { readonly sellerId: Id<'Seller'> }, limit: number) {
    return Promise.resolve(
      [...this.records.values()]
        .filter((r) => (UNIT_SALE_TYPES as readonly string[]).includes(r.type))
        .filter((r) => r.ownerSellerId === null || r.ownerSellerId === scope.sellerId)
        .slice(0, limit),
    );
  }
  runningBudgets(_market: MarketContext, now: Temporal.Instant, ownerSellerId?: Id<'Seller'>) {
    return Promise.resolve(
      [...this.records.values()].flatMap((r) =>
        r.budgetMinor === null ||
        (ownerSellerId !== undefined && r.ownerSellerId !== ownerSellerId) ||
        r.status !== 'ACTIVE' ||
        r.startsAt.epochMilliseconds > now.epochMilliseconds ||
        (r.endsAt !== null && r.endsAt.epochMilliseconds <= now.epochMilliseconds)
          ? []
          : [
              {
                id: r.id,
                type: r.type,
                budgetMinor: r.budgetMinor,
                spentMinor: this.usage.get(r.id)?.spentMinor ?? 0n,
              },
            ],
      ),
    );
  }
  search(_market: MarketContext, search: PromotionSearch, now: Temporal.Instant) {
    const key = (r: PromotionRecord): number | string =>
      search.sort === 'STARTS'
        ? r.startsAt.epochMilliseconds
        : search.sort === 'ENDS'
          ? (r.endsAt?.epochMilliseconds ?? Number.MAX_SAFE_INTEGER)
          : search.sort === 'NAME'
            ? r.name
            : search.sort === 'USES'
              ? (this.usage.get(r.id)?.usesCount ?? 0)
              : r.createdAt.epochMilliseconds;
    const sign = search.descending ? -1 : 1;
    const all = [...this.records.values()]
      .filter(this.matches(search, now, search.criterion))
      .sort((a, b) => {
        const x = key(a);
        const y = key(b);
        return (x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0) * sign;
      });
    return Promise.resolve({
      records: all.slice(search.offset, search.offset + search.limit),
      total: all.length,
    });
  }
  countByCriterion(_market: MarketContext, search: PromotionSearch, now: Temporal.Instant) {
    const counts = new Map<StatusCriterion | 'ALL', number>();
    const all = [...this.records.values()];
    counts.set('ALL', all.filter(this.matches(search, now, null)).length);
    for (const criterion of [
      'ACTIVE',
      'SCHEDULED',
      'PAUSED',
      'NEEDS_REVIEW',
      'ENDED',
      'PENDING_APPROVAL',
      'REJECTED',
      'BUDGET_USED_UP',
    ] as const) {
      counts.set(criterion, all.filter(this.matches(search, now, criterion)).length);
    }
    return Promise.resolve(counts as CriterionCounts);
  }
  listLive(_market: MarketContext, now: Temporal.Instant, scope: LiveScope) {
    this.lastScope = scope;
    return Promise.resolve(
      [...this.records.values()].filter(
        (r) =>
          r.status === 'ACTIVE' &&
          r.startsAt.epochMilliseconds <= now.epochMilliseconds &&
          (r.endsAt === null || r.endsAt.epochMilliseconds > now.epochMilliseconds) &&
          isOpenAt(r.hours, now) &&
          (r.ownerSellerId === null || scope.sellerIds.includes(r.ownerSellerId)) &&
          (r.productIds.length === 0 || r.productIds.some((p) => scope.productIds.includes(p))),
      ),
    );
  }
  listOpenCampaigns(
    _market: MarketContext,
    now: Temporal.Instant,
    sellerId: Id<'Seller'>,
    promotionId?: Id<'Promotion'>,
  ) {
    return Promise.resolve(
      [...this.records.values()]
        .filter(
          (r) =>
            (promotionId === undefined || r.id === promotionId) &&
            r.type === 'CO_FUNDED_CAMPAIGN' &&
            r.funding === 'CO_FUNDED' &&
            r.status === 'ACTIVE' &&
            (r.endsAt === null || r.endsAt.epochMilliseconds > now.epochMilliseconds) &&
            (r.sellerIds.length === 0 || r.sellerIds.includes(sellerId)),
        )
        .sort(
          (a, b) =>
            a.startsAt.epochMilliseconds - b.startsAt.epochMilliseconds ||
            (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        ),
    );
  }
  listLiveOfTypes(
    _market: MarketContext,
    now: Temporal.Instant,
    types: readonly PromotionRecord['type'][],
  ) {
    return Promise.resolve(
      [...this.records.values()]
        .filter(
          (r) =>
            types.includes(r.type) &&
            r.status === 'ACTIVE' &&
            r.startsAt.epochMilliseconds <= now.epochMilliseconds &&
            (r.endsAt === null || r.endsAt.epochMilliseconds > now.epochMilliseconds) &&
            isOpenAt(r.hours, now),
        )
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    );
  }
  existingCodes(_market: MarketContext, codes: readonly string[]) {
    const wanted = new Set(codes);
    return Promise.resolve(
      new Set(
        [...this.records.values()].flatMap((r) =>
          r.code !== null && wanted.has(r.code) ? [r.code] : [],
        ),
      ) as ReadonlySet<string>,
    );
  }
  countGroupSegmentUses(_market: MarketContext, groupId: string, now: Temporal.Instant) {
    return Promise.resolve(
      [...this.records.values()].filter(
        (r) =>
          r.segmentKind === 'MANUAL_GROUP' &&
          r.segmentGroupId === groupId &&
          (r.status === 'ACTIVE' || r.status === 'PENDING_APPROVAL' || r.status === 'PAUSED') &&
          (r.endsAt === null || r.endsAt.epochMilliseconds > now.epochMilliseconds),
      ).length,
    );
  }
  countCounting(_market: MarketContext, sellerId: Id<'Seller'>, now: Temporal.Instant) {
    return Promise.resolve(
      [...this.records.values()].filter(
        (r) =>
          r.ownerSellerId === sellerId &&
          (r.status === 'ACTIVE' || r.status === 'PENDING_APPROVAL') &&
          (r.endsAt === null || r.endsAt.epochMilliseconds > now.epochMilliseconds),
      ).length,
    );
  }
  usageOf(_market: MarketContext, ids: readonly Id<'Promotion'>[]) {
    return Promise.resolve(
      new Map(
        ids.flatMap((id) => (this.usage.has(id) ? [[id, this.usage.get(id)!] as const] : [])),
      ),
    );
  }
}

export class MemoryOptIns implements OptInRepository {
  readonly rows = new Map<string, OptInRecord>();
  private key = (p: Id<'Promotion'>, s: Id<'Seller'>) => `${p}:${s}`;
  find(_market: MarketContext, promotionId: Id<'Promotion'>, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.rows.get(this.key(promotionId, sellerId)) ?? null);
  }
  optIn(
    _market: MarketContext,
    promotionId: Id<'Promotion'>,
    sellerId: Id<'Seller'>,
    at: Temporal.Instant,
  ) {
    this.rows.set(this.key(promotionId, sellerId), {
      promotionId,
      sellerId,
      optedInAt: at,
      withdrawnAt: null,
    });
    return Promise.resolve();
  }
  withdraw(
    _market: MarketContext,
    promotionId: Id<'Promotion'>,
    sellerId: Id<'Seller'>,
    at: Temporal.Instant,
  ) {
    const row = this.rows.get(this.key(promotionId, sellerId));
    if (row) this.rows.set(this.key(promotionId, sellerId), { ...row, withdrawnAt: at });
    return Promise.resolve();
  }
  withdrawAll(_market: MarketContext, promotionId: Id<'Promotion'>, at: Temporal.Instant) {
    const sellers: Id<'Seller'>[] = [];
    for (const [key, row] of this.rows) {
      if (row.promotionId !== promotionId || row.withdrawnAt !== null) continue;
      this.rows.set(key, { ...row, withdrawnAt: at });
      sellers.push(row.sellerId);
    }
    return Promise.resolve(sellers.sort() as readonly Id<'Seller'>[]);
  }
  listOf(_market: MarketContext, promotionId: Id<'Promotion'>) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter((row) => row.promotionId === promotionId)
        .sort((a, b) => a.optedInAt.epochMilliseconds - b.optedInAt.epochMilliseconds),
    );
  }
  ofSeller(
    _market: MarketContext,
    sellerId: Id<'Seller'>,
    promotionIds: readonly Id<'Promotion'>[],
  ) {
    const rows = [...this.rows.values()].filter(
      (row) => row.sellerId === sellerId && promotionIds.includes(row.promotionId),
    );
    return Promise.resolve(new Map(rows.map((row) => [row.promotionId, row] as const)));
  }
  liveSellers(_market: MarketContext, promotionIds: readonly Id<'Promotion'>[]) {
    const map = new Map<Id<'Promotion'>, Id<'Seller'>[]>();
    for (const row of this.rows.values()) {
      if (row.withdrawnAt !== null || !promotionIds.includes(row.promotionId)) continue;
      map.set(row.promotionId, [...(map.get(row.promotionId) ?? []), row.sellerId]);
    }
    return Promise.resolve(map as ReadonlyMap<Id<'Promotion'>, readonly Id<'Seller'>[]>);
  }
}

export class MemoryReviewQueue implements ReviewQueueRepository {
  readonly entries = new Map<Id<'PromotionReview'>, ReviewEntry>();
  open(_market: MarketContext, entry: ReviewEntry) {
    const open = [...this.entries.values()].find(
      (e) => e.promotionId === entry.promotionId && e.status === 'OPEN',
    );
    // One open entry per promotion: a second one moves the first to the new reason and time.
    if (open) {
      this.entries.set(open.id, { ...open, reason: entry.reason, openedAt: entry.openedAt });
    } else {
      this.entries.set(entry.id, entry);
    }
    return Promise.resolve();
  }
  find(_market: MarketContext, id: Id<'PromotionReview'>) {
    return Promise.resolve(this.entries.get(id) ?? null);
  }
  listOpen(_market: MarketContext, limit: number) {
    return Promise.resolve(
      [...this.entries.values()]
        .filter((e) => e.status === 'OPEN')
        .sort((a, b) => a.openedAt.epochMilliseconds - b.openedAt.epochMilliseconds)
        .slice(0, limit),
    );
  }
  openSummary() {
    const open = [...this.entries.values()].filter((e) => e.status === 'OPEN');
    return Promise.resolve({ count: open.length, promotionIds: open.map((e) => e.promotionId) });
  }
  decide(
    _market: MarketContext,
    id: Id<'PromotionReview'>,
    status: 'APPROVED' | 'REJECTED',
    at: Temporal.Instant,
    _by: Id<'Account'>,
    rejection: ReviewRejection | null,
  ) {
    const entry = this.entries.get(id);
    if (entry) this.entries.set(id, { ...entry, status, decidedAt: at, rejection });
    return Promise.resolve();
  }
  /** Set by a test that searches: the filters and a sort read the promotion itself. */
  promotions: MemoryPromotions | null = null;
  private matching(search: ReviewSearch) {
    const of = (entry: ReviewEntry) => this.promotions?.records.get(entry.promotionId);
    const text = search.text?.toLowerCase() ?? null;
    const at = (entry: ReviewEntry) =>
      (search.sort === 'STARTS'
        ? of(entry)?.startsAt
        : search.sort === 'DECIDED'
          ? entry.decidedAt
          : entry.openedAt
      )?.epochMilliseconds ?? null;
    const sign = search.descending ? -1 : 1;
    return [...this.entries.values()]
      .filter(
        (entry) =>
          (search.reasons.length === 0 || search.reasons.includes(entry.reason)) &&
          (search.types.length === 0 || search.types.includes(of(entry)!.type)) &&
          (search.sellerId === null || search.sellerId === entry.sellerId) &&
          (search.onlyIds === null || search.onlyIds.includes(entry.id)) &&
          (text === null ||
            of(entry)!.name.toLowerCase().includes(text) ||
            (of(entry)!.code ?? '').toLowerCase().startsWith(text)),
      )
      .sort((a, b) => {
        const [x, y] = [at(a), at(b)];
        if (x === y) return sign * a.id.localeCompare(b.id);
        // Undecided entries come last in either direction, as in the database.
        if (x === null) return 1;
        return y === null ? -1 : sign * (x - y);
      });
  }
  search(_market: MarketContext, search: ReviewSearch) {
    const found = this.matching(search).filter(
      (entry) => search.status === null || entry.status === search.status,
    );
    return Promise.resolve({
      entries: found.slice(search.offset, search.offset + search.limit),
      total: found.length,
    });
  }
  countByStatus(_market: MarketContext, search: ReviewSearch) {
    const counts = new Map<ReviewStatus, number>();
    for (const { status } of this.matching(search)) {
      counts.set(status, (counts.get(status) ?? 0) + 1);
    }
    return Promise.resolve(counts);
  }
  sellers(_market: MarketContext, limit: number) {
    const ids = [...new Set([...this.entries.values()].map((entry) => entry.sellerId))];
    return Promise.resolve(ids.sort().slice(0, limit));
  }
  openOf(_market: MarketContext, promotionIds: readonly Id<'Promotion'>[]) {
    return Promise.resolve(
      new Map(
        [...this.entries.values()]
          .filter((e) => e.status === 'OPEN' && promotionIds.includes(e.promotionId))
          .map((e) => [e.promotionId, e.id] as const),
      ),
    );
  }
  rejectionsOf(_market: MarketContext, promotionIds: readonly Id<'Promotion'>[]) {
    const found = new Map<Id<'Promotion'>, ReviewRejection>();
    for (const entry of this.entries.values()) {
      if (entry.rejection !== null && promotionIds.includes(entry.promotionId)) {
        found.set(entry.promotionId, entry.rejection);
      }
    }
    return Promise.resolve(found);
  }
}

export class MemoryPromotionsSetting implements MarketSettingRepository {
  row: MarketSettingRecord | null = null;
  find() {
    return Promise.resolve(this.row);
  }
  save(_market: MarketContext, record: MarketSettingRecord) {
    this.row = record;
    return Promise.resolve();
  }
}

export class MemoryFirstOrder implements FirstOrderSettingsRepository {
  row: FirstOrderSettings | null = null;
  find() {
    return Promise.resolve(this.row);
  }
  contended = false;
  findForUpdate() {
    if (this.contended) return Promise.reject(new LockContendedError('promotions.first-order'));
    return Promise.resolve(this.row);
  }
  save(_market: MarketContext, settings: FirstOrderSettings) {
    this.row = settings;
    return Promise.resolve();
  }
}

export class MemoryThresholds implements ShippingThresholdRepository {
  readonly rows = new Map<string, ShippingThresholdRecord>();
  list() {
    return Promise.resolve([...this.rows.values()]);
  }
  find(_market: MarketContext, zoneCode: string) {
    return Promise.resolve(this.rows.get(zoneCode) ?? null);
  }
  saveMany(
    _market: MarketContext,
    zones: readonly { readonly newId: Id<'FreeShippingThreshold'>; readonly zoneCode: string }[],
    thresholdMinor: bigint,
  ) {
    for (const { newId, zoneCode } of zones) {
      const existing = this.rows.get(zoneCode);
      this.rows.set(zoneCode, { id: existing?.id ?? newId, zoneCode, thresholdMinor });
    }
    return Promise.resolve();
  }
  removeMany(_market: MarketContext, zoneCodes: readonly string[]) {
    for (const zoneCode of zoneCodes) this.rows.delete(zoneCode);
    return Promise.resolve();
  }
}

export class MemoryFreeShipping implements FreeShippingModeRepository {
  row: FreeShippingModeRecord | null = null;
  readonly sellers = new Map<Id<'Seller'>, SellerShippingThresholdRecord>();
  contended = false;
  find() {
    return Promise.resolve(this.row);
  }
  findForUpdate() {
    if (this.contended)
      return Promise.reject(new LockContendedError('promotions.free-shipping-mode'));
    return Promise.resolve(this.row);
  }
  ensure(_market: MarketContext, record: FreeShippingModeRecord) {
    this.row ??= record;
    return Promise.resolve();
  }
  save(_market: MarketContext, record: FreeShippingModeRecord) {
    this.row = record;
    return Promise.resolve();
  }
  listSellers() {
    return Promise.resolve([...this.sellers.values()]);
  }
  sellersOf(_market: MarketContext, sellerIds: readonly Id<'Seller'>[]) {
    const out = new Map<Id<'Seller'>, bigint>();
    for (const sellerId of sellerIds) {
      const row = this.sellers.get(sellerId);
      if (row !== undefined) out.set(sellerId, row.thresholdMinor);
    }
    return Promise.resolve(out as ReadonlyMap<Id<'Seller'>, bigint>);
  }
  findSeller(_market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.sellers.get(sellerId) ?? null);
  }
  saveSellers(
    _market: MarketContext,
    sellers: readonly {
      readonly newId: Id<'SellerShippingThreshold'>;
      readonly sellerId: Id<'Seller'>;
    }[],
    thresholdMinor: bigint,
  ) {
    for (const { newId, sellerId } of sellers) {
      const existing = this.sellers.get(sellerId);
      this.sellers.set(sellerId, { id: existing?.id ?? newId, sellerId, thresholdMinor });
    }
    return Promise.resolve();
  }
  removeSellers(_market: MarketContext, sellerIds: readonly Id<'Seller'>[]) {
    for (const sellerId of sellerIds) this.sellers.delete(sellerId);
    return Promise.resolve();
  }
}

/** A free-delivery row that is on, for a spec that is not about the settings themselves. */
export const freeDeliveryOn = (
  record: Partial<FreeShippingModeRecord> = {},
): FreeShippingModeRecord => ({
  mode: 'WHOLE_CART',
  sellerDefaultMinor: 5000n,
  enabled: true,
  defaultThresholdMinor: 5000n,
  version: 1,
  ...record,
});

export class FakeFreeDeliveryTargets implements FreeDeliveryTargets {
  codes: string[] = ['metro', 'remote'];
  readonly strangers = new Set<Id<'Seller'>>();
  sellersFail = false;
  /** Whole areas in place of the plain ones made from `codes`. */
  areas: readonly FreeDeliveryArea[] | null = null;
  readonly postcodes = new Map<string, string>();
  readonly approved = new Map<Id<'Seller'>, string>();
  readonly otherNames = new Map<Id<'Seller'>, string>();
  async areaDirectory() {
    return {
      areas: await this.areasOf(),
      areaOfPostcode: (postcode: string) => this.postcodes.get(postcode) ?? null,
    };
  }
  approvedStoreNames(): Promise<ReadonlyMap<Id<'Seller'>, string> | 'unavailable'> {
    return Promise.resolve(this.sellersFail ? 'unavailable' : this.approved);
  }
  storeNames(
    _context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, string | null> | 'unavailable'> {
    return Promise.resolve(
      new Map(sellerIds.map((id) => [id, this.otherNames.get(id) ?? null] as const)),
    );
  }
  areasOf(): Promise<readonly FreeDeliveryArea[]> {
    if (this.areas !== null) return Promise.resolve(this.areas);
    return Promise.resolve(
      this.codes.map((code) => ({
        code,
        names: { en: code },
        region: null,
        deliveryEnabled: code !== 'remote',
      })),
    );
  }
  unknownSellers(_context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    return Promise.resolve(
      this.sellersFail
        ? ('unavailable' as const)
        : sellerIds.filter((id) => this.strangers.has(id)),
    );
  }
}

export class FakeSellerActivity implements SellerActivity {
  readonly since = new Map<Id<'Seller'>, Temporal.Instant>();
  activeSince(_context: CallContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.since.get(sellerId) ?? null);
  }
  /** Null: no approved file. */
  zone: string | null = null;
  zoneUnreadable = false;
  operatingZone() {
    return Promise.resolve(this.zoneUnreadable ? null : { zone: this.zone });
  }
}

export class FakePriceHistory implements PriceHistory {
  days: number | null = null;
  /** When buyers could buy every unit. */
  during: readonly TimeSpan[] = [{ from: Temporal.Instant.fromEpochMilliseconds(0), to: null }];
  /** How many asks each call held. */
  readonly asked: number[] = [];
  /** The window each call named. */
  readonly windows: { readonly windowDays: number; readonly from: Temporal.Instant }[] = [];
  daysSoldAtPrice(
    _context: CallContext,
    asks: readonly unknown[],
    windowDays: number,
    from: Temporal.Instant,
  ) {
    this.asked.push(asks.length);
    this.windows.push({ windowDays, from });
    return Promise.resolve(
      asks.map(() => (this.days === null ? null : { days: this.days, during: this.during })),
    );
  }
}

/** The Market's starting was-price rule, until a test changes it; null: none, or unreadable. */
export class FakeWasPriceRules implements WasPriceRules {
  rule: WasPriceRule | null = { windowDays: 90, minDaysAtPrice: 28 };
  inForce() {
    return Promise.resolve(this.rule);
  }
}

export class FakeSellerCommission implements SellerCommission {
  /** Null = unreadable. */
  rate: number | null = 1500;
  /** The tax rate of a line in no category (no Offer named), basis points; null = unreadable. */
  taxBps: number | null = 1000;
  /** An Offer's own category rate; an Offer not listed has no published category (null). */
  readonly offerTaxBps = new Map<Id<'Offer'>, number>();
  readonly taxAsked: (Id<'Offer'> | null)[] = [];
  readonly asked: { amount: bigint; taxInclusive: boolean; taxRateBps: number }[] = [];
  /** The tax on the commission, on top of it; null = none. */
  commissionTaxBps: number | null = null;
  lineTaxRate(_context: CallContext, offerId: Id<'Offer'> | null) {
    this.taxAsked.push(offerId);
    if (offerId === null) {
      return Promise.resolve(
        this.taxBps === null ? null : { rateBps: this.taxBps, estimated: true },
      );
    }
    const own = this.offerTaxBps.get(offerId);
    return Promise.resolve(own === undefined ? null : { rateBps: own, estimated: false });
  }
  /** The Offer of each reading: its category may have another rate. */
  readonly offersAsked: (Id<'Offer'> | null)[] = [];
  commissionOn(
    _context: CallContext,
    amount: bigint,
    taxInclusive: boolean,
    taxRateBps: number,
    offerId: Id<'Offer'> | null,
  ) {
    this.offersAsked.push(offerId);
    this.asked.push({ amount, taxInclusive, taxRateBps });
    if (this.rate === null) return Promise.resolve(null);
    const half = (n: bigint, d: bigint) => (n * 2n + d) / (d * 2n);
    // The ledger's rule (`lineCommission`): tax off an inclusive amount at the line's own rate.
    const base = taxInclusive ? half(amount * 10000n, 10000n + BigInt(taxRateBps)) : amount;
    const commission = half(base * BigInt(this.rate), 10000n);
    const tax = half(commission * BigInt(this.commissionTaxBps ?? 0), 10000n);
    return Promise.resolve({
      rateBps: this.rate,
      commissionBase: base,
      commission,
      commissionTaxRateBps: this.commissionTaxBps,
      commissionTaxIncluded: false,
      commissionTax: tax,
      sellerReceives: amount - commission - tax,
    });
  }
}

/** Names every product but the ones in `unknown`, which have no page. */
export class FakeProductNames implements ProductNames {
  readonly unknown = new Set<string>();
  productNames(_context: CallContext, productIds: readonly Id<'Product'>[]) {
    return Promise.resolve(
      new Map(
        productIds
          .filter((id) => !this.unknown.has(id))
          .map((id) => [id, `Product ${id.slice(-4)}`]),
      ),
    );
  }
}

/** Every tax answer about the platform's money is in, whatever the Market of the test has. */
export const everyTaxTopicOpen: PromotionsPolicy['openTopics'] = () =>
  Promise.resolve(new Set(PROMOTION_TAX_TOPICS));

/** Every tax answer about the platform's money is in, or none, as a test says while it runs. */
export const taxTopicsWhile =
  (answered: () => boolean): PromotionsPolicy['openTopics'] =>
  (context) =>
    answered() ? everyTaxTopicOpen(context) : Promise.resolve(new Set());

/** A policy whose limits are those of the Market file: no admin changed one. */
export const policyOf = (
  settings: PromotionsPolicy['settings'],
  openTopics: PromotionsPolicy['openTopics'],
): PromotionsPolicy => ({
  settings,
  openTopics,
  inForce: (market) => {
    const own = settings(market);
    return Promise.resolve(own && { ...own, limitsApplied: true });
  },
});

/** The Market's own settings with gifts with purchase switched on. */
export const withGifts = (policy: PromotionsPolicy): PromotionsPolicy =>
  policyOf(
    (market) => {
      const own = policy.settings(market);
      return own === null ? null : { ...own, rules: { ...own.rules, giftWithPurchase: true } };
    },
    (context) => policy.openTopics(context),
  );

/** The Market's own settings with the shop's customer groups and near-expiry sales switched on. */
export const withShopOffers = (policy: PromotionsPolicy): PromotionsPolicy =>
  policyOf(
    (market) => {
      const own = policy.settings(market);
      return own === null
        ? null
        : { ...own, rules: { ...own.rules, shopCustomerGroups: true, nearExpirySale: true } };
    },
    (context) => policy.openTopics(context),
  );

/** A seller's catalogue: the products it sells and the sell units it owns. */
export class FakeSellerCatalogue implements SellerCatalogue {
  /** Null = unknown. */
  sells: ReadonlySet<Id<'Product'>> | null = new Set();
  owns = true;
  /** The product of the sell unit asked about. */
  product = '01990000-0000-7000-8000-0000000000d1' as Id<'Product'>;
  sellsProducts() {
    return Promise.resolve(this.sells);
  }
  productOfSellUnit() {
    return Promise.resolve(this.owns ? this.product : null);
  }
}

/** Spends a proof once: refuses with `second-factor.required` until `fresh` is set. */
export class FakeStepUp implements StepUpProofConsumer {
  fresh = false;
  readonly spent: string[] = [];
  constructor(private readonly now: () => Temporal.Instant) {}
  /** What each spent proof was for; undefined for an action without a subject. */
  readonly subjects: (string | undefined)[] = [];
  consume(_context: CallContext, actionKey: string, subject?: string) {
    if (!this.fresh) {
      const refusal: StepUpRefusal = { code: 'second-factor.required', actionKey };
      return Promise.resolve({ ok: false as const, error: refusal });
    }
    this.fresh = false;
    this.spent.push(actionKey);
    this.subjects.push(subject);
    const value: ConsumedStepUp = {
      sessionId: '01990000-0000-7000-8000-000000000061' as Id<'Session'>,
      verifiedAt: this.now(),
    };
    return Promise.resolve(ok(value));
  }
}

/** The generated codes in memory: unique per Market by hash, never deleted. */
export class MemoryBatchCodes implements BatchCodeRepository {
  readonly rows = new Map<string, BatchCodeRecord & { readonly batchId: Id<'PromotionBatch'> }>();
  /** The account a single-use code is tied to ({@link MemorySavedCodes}). */
  readonly tied = new Map<string, string>();
  /** The uses that hold, by order: the code and the account. */
  readonly held = new Map<string, { readonly codeHash: string; readonly accountId: string }>();
  find(_market: MarketContext, codeHash: string) {
    const record: BatchCodeRecord | null = this.rows.get(codeHash) ?? null;
    return Promise.resolve(record);
  }
  accountUses(_market: MarketContext, codeHash: string, accountId: Id<'Account'>) {
    return Promise.resolve(
      [...this.held.values()].filter((u) => u.codeHash === codeHash && u.accountId === accountId)
        .length,
    );
  }
  existing(_market: MarketContext, hashes: readonly string[]) {
    return Promise.resolve(new Set(hashes.filter((hash) => this.rows.has(hash))));
  }
  insertMany(
    _market: MarketContext,
    promotionId: Id<'Promotion'>,
    batchId: Id<'PromotionBatch'>,
    hashes: readonly string[],
    _at?: Temporal.Instant,
    limits: BatchCodeLimits = { maxUses: 1, maxUsesPerAccount: 1 },
  ) {
    for (const hash of hashes) {
      if (this.rows.has(hash)) throw new Error('unique violation: promotion_batch_codes');
      this.rows.set(hash, { promotionId, batchId, ...limits, uses: 0 });
    }
    return Promise.resolve();
  }
  count(_market: MarketContext, promotionId: Id<'Promotion'>) {
    const mine = [...this.rows.values()].filter((row) => row.promotionId === promotionId);
    const count: BatchCodeCount = {
      total: mine.length,
      used: mine.filter((row) => row.uses > 0).length,
      uses: mine.reduce((sum, row) => sum + row.uses, 0),
      maxUses: mine.reduce((sum, row) => sum + row.maxUses, 0),
    };
    return Promise.resolve(count);
  }
  /** Every use of the code is taken, by orders of nobody in particular. */
  markUsed(hash: string) {
    const row = this.rows.get(hash);
    if (row === undefined) throw new Error('no such code');
    this.rows.set(hash, { ...row, uses: row.maxUses });
  }
  take(hash: string, orderId: string, accountId: string): boolean {
    const holds = this.held.get(orderId);
    if (holds !== undefined) return holds.codeHash === hash;
    if ((this.tied.get(hash) ?? accountId) !== accountId) return false;
    const row = this.rows.get(hash);
    const own = [...this.held.values()].filter(
      (use) => use.codeHash === hash && use.accountId === accountId,
    ).length;
    if (row === undefined || row.uses >= row.maxUses || own >= row.maxUsesPerAccount) return false;
    this.held.set(orderId, { codeHash: hash, accountId });
    this.rows.set(hash, { ...row, uses: row.uses + 1 });
    return true;
  }
  giveBack(orderId: string) {
    const use = this.held.get(orderId);
    if (use === undefined) return;
    this.held.delete(orderId);
    const row = this.rows.get(use.codeHash)!;
    this.rows.set(use.codeHash, { ...row, uses: row.uses - 1 });
  }
}

/** The codes in customers' accounts, on the code rows of a {@link MemoryBatchCodes}. */
export class MemorySavedCodes implements SavedCodeRepository {
  readonly rows = new Map<string, SavedCode>();
  /** The orders whose use is final (the order is paid). */
  readonly paid = new Set<string>();
  /** The customer's own live uses of each public code's promotion. */
  readonly publicUses = new Map<string, number>();
  constructor(readonly codes = new MemoryBatchCodes()) {}
  private now(row: SavedCode): SavedCodeRecord {
    const { codeHash, customerAccountId } = row;
    if (codeHash === null) {
      const ownUses = this.publicUses.get(row.promotionId) ?? 0;
      return { ...row, limits: null, ownUses, ownConfirmedUses: 0 };
    }
    const { maxUses, maxUsesPerAccount, uses } = this.codes.rows.get(codeHash)!;
    const own = [...this.codes.held].filter(
      ([, use]) => use.codeHash === codeHash && use.accountId === customerAccountId,
    );
    return {
      ...row,
      limits: { maxUses, maxUsesPerAccount, uses },
      ownUses: own.length,
      ownConfirmedUses: own.filter(([orderId]) => this.paid.has(orderId)).length,
    };
  }
  private own(accountId: Id<'Account'>) {
    return [...this.rows.values()].filter((row) => row.customerAccountId === accountId);
  }
  async save(market: MarketContext, saved: SavedCode) {
    const { codeHash, customerAccountId } = saved;
    const generated = codeHash === null ? null : this.codes.rows.get(codeHash);
    if (generated === undefined) return 'taken' as const;
    if (generated !== null && codeHash !== null) {
      const holder = this.codes.tied.get(codeHash) ?? customerAccountId;
      if (generated.uses >= generated.maxUses || holder !== customerAccountId) return 'taken';
      if (generated.maxUses === 1) this.codes.tied.set(codeHash, customerAccountId);
    }
    if ((await this.findOwn(market, customerAccountId, saved)) === null) {
      this.rows.set(saved.id, saved);
    }
    return 'saved';
  }
  findOwn(
    _market: MarketContext,
    accountId: Id<'Account'>,
    { code, codeHash }: Pick<SavedCode, 'code' | 'codeHash'>,
  ) {
    const row = this.own(accountId).find((r) => r.code === code && r.codeHash === codeHash);
    return Promise.resolve(row === undefined ? null : this.now(row));
  }
  hashOf(_market: MarketContext, accountId: Id<'Account'>, id: Id<'SavedCode'>) {
    return Promise.resolve(this.own(accountId).find((row) => row.id === id)?.codeHash ?? null);
  }
  holdOf(_market: MarketContext, codeHash: string, accountId: Id<'Account'> | null) {
    if (accountId !== null && this.own(accountId).some((row) => row.codeHash === codeHash)) {
      return Promise.resolve('own' as const);
    }
    return Promise.resolve(this.codes.tied.has(codeHash) ? ('other' as const) : ('none' as const));
  }
  listOf(_market: MarketContext, accountId: Id<'Account'>, limit: number) {
    const rows = this.own(accountId).sort((a, b) => (a.id < b.id ? 1 : -1));
    return Promise.resolve(rows.slice(0, limit).map((row) => this.now(row)));
  }
  ownersOf(...[, promotionIds, after, limit]: Parameters<SavedCodeRepository['ownersOf']>) {
    const owners = [...this.rows.values()]
      .filter((row) => promotionIds.includes(row.promotionId))
      .map((row) => row.customerAccountId);
    return Promise.resolve(accountPage(owners, after, limit));
  }
  forget(_market: MarketContext, accountId: Id<'Account'>) {
    const rows = this.own(accountId).filter(
      ({ codeHash }) => codeHash === null || !this.codes.tied.has(codeHash),
    );
    for (const row of rows) this.rows.delete(row.id);
    return Promise.resolve(rows.length);
  }
}

/** The counters of code tries, in memory; `down` makes every read fail. */
export class FakeCodeTries implements CodeTryCounters {
  readonly counts = new Map<string, number>();
  down = false;
  count(subject: string) {
    if (this.down) return Promise.reject(new Error('counters unreachable'));
    const count = (this.counts.get(subject) ?? 0) + 1;
    this.counts.set(subject, count);
    return Promise.resolve({ count, retryAfterSeconds: 60 });
  }
  giveBack(subject: string) {
    this.counts.set(subject, (this.counts.get(subject) ?? 0) - 1);
    return Promise.resolve();
  }
}

/** Personal coupons in memory, on the code rows (and so the uses) of a {@link MemoryBatchCodes}. */
export class MemoryCoupons implements CouponRepository {
  readonly rows = new Map<string, CouponRecord>();
  /** The orders whose use is final (the order is paid). */
  readonly paid = new Set<string>();
  constructor(readonly codes = new MemoryBatchCodes()) {}
  private now(row: CouponRecord): CouponRecord {
    const confirmedUses = [...this.codes.held].filter(
      ([orderId, use]) => use.codeHash === row.codeHash && this.paid.has(orderId),
    ).length;
    return { ...row, uses: this.codes.rows.get(row.codeHash)!.uses, confirmedUses };
  }
  private where(match: (row: CouponRecord) => boolean): CouponRecord | null {
    const row = [...this.rows.values()].find(match);
    return row === undefined ? null : this.now(row);
  }
  find(_market: MarketContext, id: Id<'Coupon'>) {
    return Promise.resolve(this.where((row) => row.id === id));
  }
  findForUpdate(market: MarketContext, id: Id<'Coupon'>) {
    return this.find(market, id);
  }
  referrerCouponTotal(_market: MarketContext, referrerAccountId: Id<'Account'>) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (row) =>
            row.source === 'INVITE' &&
            row.customerAccountId === referrerAccountId &&
            row.issueKey.endsWith(':referrer') &&
            !row.testMode &&
            row.cancelledAt === null,
        )
        .reduce((sum, row) => sum + (row.amountMinor ?? 0n), 0n),
    );
  }
  findByIssueKey(_market: MarketContext, source: string, issueKey: string) {
    return Promise.resolve(this.where((row) => row.source === source && row.issueKey === issueKey));
  }
  async insert(market: MarketContext, coupon: CouponRecord) {
    if (await this.findByIssueKey(market, coupon.source, coupon.issueKey)) return 'duplicate';
    const batchId = coupon.id as string as Id<'PromotionBatch'>;
    const limits = { maxUses: coupon.maxUses, maxUsesPerAccount: coupon.maxUses };
    await this.codes.insertMany(
      market,
      coupon.promotionId,
      batchId,
      [coupon.codeHash],
      coupon.grantedAt,
      limits,
    );
    this.rows.set(coupon.id, coupon);
    return 'inserted';
  }
  cancel(_market: MarketContext, id: Id<'Coupon'>, by: Id<'Account'>, at: Temporal.Instant) {
    const row = this.rows.get(id);
    if (row === undefined || row.cancelledAt !== null) return Promise.resolve(false);
    this.rows.set(id, { ...row, cancelledAt: at, cancelledByAccountId: by, cancelReason: 'ADMIN' });
    return Promise.resolve(true);
  }
  cancelAllOf(
    _market: MarketContext,
    accountId: Id<'Account'>,
    cancelReason: 'ACCOUNT_DELETED',
    at: Temporal.Instant,
  ) {
    const open = [...this.rows.values()].filter(
      (row) => row.customerAccountId === accountId && row.cancelledAt === null,
    );
    for (const row of open) this.rows.set(row.id, { ...row, cancelledAt: at, cancelReason });
    return Promise.resolve(open.length);
  }
  listOf(
    _market: MarketContext,
    accountId: Id<'Account'>,
    limit: number,
    after: Id<'Coupon'> | null,
  ) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter((row) => row.customerAccountId === accountId && (after === null || row.id < after))
        .sort((a, b) => (a.id < b.id ? 1 : -1))
        .slice(0, limit)
        .map((row) => this.now(row)),
    );
  }
  ownersOfEnding(...[, ending, after, limit]: Parameters<CouponRepository['ownersOfEnding']>) {
    const within = (at: Temporal.Instant | null) =>
      at !== null &&
      at.epochMilliseconds >= ending.from.epochMilliseconds &&
      at.epochMilliseconds < ending.to.epochMilliseconds;
    const owners = [...this.rows.values()]
      .filter((row) => row.cancelledAt === null && !row.testMode)
      .filter((row) => within(row.endsAt) || ending.promotionIds.includes(row.promotionId))
      .map((row) => row.customerAccountId);
    return Promise.resolve(accountPage(owners, after, limit));
  }
}

/** One page of the distinct accounts, by id. */
const accountPage = (
  accountIds: readonly Id<'Account'>[],
  after: Id<'Account'> | null,
  limit: number,
) =>
  [...new Set(accountIds)]
    .filter((id) => after === null || id > after)
    .sort()
    .slice(0, limit);

/** The reads of the admin list of coupons over the promotions and coupons in memory. */
export class MemoryCouponList implements CouponListReader {
  /** What the platform paid for the coupons, by code hash. */
  readonly costs = new Map<string, bigint>();
  /** The windows of personal coupons that were asked for. */
  readonly windows: CouponGrantWindow[] = [];
  constructor(
    private readonly promotions: MemoryPromotions,
    private readonly coupons: MemoryCoupons,
  ) {}
  codePromotions() {
    return Promise.resolve(
      [...this.promotions.records.values()]
        .filter((r) => r.ownerSellerId === null && ['CART_CODE', 'BATCH_CODE'].includes(r.type))
        .map((record) => ({ record, usage: this.promotions.usage.get(record.id)! })),
    );
  }
  generatedCodes(_market: MarketContext, ids: readonly Id<'Promotion'>[]) {
    const personal = new Set([...this.coupons.rows.values()].map((row) => row.codeHash));
    const answer = new Map<Id<'Promotion'>, GeneratedCodes>();
    for (const id of ids) {
      const mine = [...this.coupons.codes.rows].filter(
        ([hash, row]) => row.promotionId === id && !personal.has(hash),
      );
      if (mine.length === 0) continue;
      const allowed = mine.map(([, row]) => row.maxUses);
      answer.set(id, {
        codes: mine.length,
        uses: mine.reduce((sum, [, row]) => sum + row.uses, 0),
        maxUses: allowed.reduce((sum, one) => sum + one, 0),
        minUsesPerCode: Math.min(...allowed),
        maxUsesPerCode: Math.max(...allowed),
      });
    }
    return Promise.resolve(answer);
  }
  private matching(filter: CouponGrantFilter, now: Temporal.Instant): CouponRecord[] {
    const isAt = (end: Temporal.Instant | null) =>
      end !== null && end.epochMilliseconds <= now.epochMilliseconds;
    const statusOf = (row: CouponRecord) => {
      if (row.uses >= row.maxUses) return 'USED_UP';
      if (row.cancelledAt !== null) return 'CANCELLED';
      return isAt(row.endsAt) ? 'EXPIRED' : filter.promotionStatus.get(row.promotionId);
    };
    return [...this.coupons.rows.values()]
      .map((row) => ({ ...row, uses: this.coupons.codes.rows.get(row.codeHash)!.uses }))
      .filter(
        (row) =>
          (filter.promotionIds === null || filter.promotionIds.includes(row.promotionId)) &&
          (filter.couponIds === null || filter.couponIds.includes(row.id)) &&
          (filter.customerAccountId === null ||
            filter.customerAccountId === row.customerAccountId) &&
          (filter.sources.length === 0 || filter.sources.includes(row.source)) &&
          (filter.testMode === null || filter.testMode === row.testMode) &&
          (filter.status === null || filter.status === statusOf(row)),
      );
  }
  grants(
    _market: MarketContext,
    filter: CouponGrantFilter,
    window: CouponGrantWindow,
    now: Temporal.Instant,
  ) {
    this.windows.push(window);
    const sign = window.descending ? -1 : 1;
    return Promise.resolve(
      this.matching(filter, now)
        .sort((a, b) => {
          const byUses = window.sort === 'USES' ? a.uses - b.uses : 0;
          return sign * (byUses !== 0 ? byUses : a.id < b.id ? -1 : 1);
        })
        .slice(window.offset, window.offset + window.limit),
    );
  }
  countGrants(_market: MarketContext, filter: CouponGrantFilter, now: Temporal.Instant) {
    return Promise.resolve(this.matching(filter, now).length);
  }
  costOf(_market: MarketContext, hashes: readonly string[]) {
    return Promise.resolve(new Map([...this.costs].filter(([hash]) => hashes.includes(hash))));
  }
}

/** Every account is an active customer, unless a test says otherwise. */
/** Who counts as the two admins of a coupon above a limit; everybody unless a spec says otherwise. */
export class FakeSettledAdmins implements SettledAdmins {
  readonly fresh = new Set<string>();
  down = false;
  approvers(context: CallContext) {
    const { actor } = context;
    if (this.down) return Promise.resolve(null);
    return Promise.resolve(
      actor.kind === 'authenticated' && !this.fresh.has(actor.accountId) ? [actor.accountId] : [],
    );
  }
  isRequesterSettled(_context: CallContext, accountId: Id<'Account'>) {
    return Promise.resolve(this.down ? null : !this.fresh.has(accountId));
  }
}

export class FakeCustomerAccounts implements CustomerAccounts {
  answer: 'active' | 'not-found' | 'unknown' = 'active';
  /** Who the customer is to the admin who asks; by default somebody else. */
  own: 'own' | 'other' | 'unknown' = 'other';
  isActiveCustomer() {
    return Promise.resolve(this.answer);
  }
  /** The accounts that were erased, for the platform itself. */
  readonly erased = new Set<string>();
  /** Whether an account is there cannot be read. */
  down = false;
  isStillThereForAdmin(context: CallContext, accountId: Id<'Account'>) {
    return this.isStillThere(context, accountId);
  }
  isStillThere(_context: CallContext, accountId: Id<'Account'>) {
    if (this.down) return Promise.resolve('unknown' as const);
    return Promise.resolve(this.erased.has(accountId) ? ('erased' as const) : ('there' as const));
  }
  isOwnAccount() {
    return Promise.resolve(this.own);
  }
  /** False for a person whose earlier account was erased, or when it cannot be told. */
  newPerson = true;
  isNewPerson() {
    return Promise.resolve(this.newPerson);
  }
  isNewAccount() {
    return Promise.resolve(this.newPerson);
  }
}

/** The apologies in memory; the locks are the database test's. */
export class MemoryApologies implements ApologyRepository {
  readonly rows = new Map<string, ApologyRecord>();
  /** The coupons, to leave out one that was cancelled before its use. */
  constructor(private readonly coupons: () => MemoryCoupons = () => new MemoryCoupons()) {}
  private counted(match: (row: ApologyRecord) => boolean): Promise<bigint> {
    const rows = [...this.rows.values()].filter((row) => {
      const coupon = row.couponId === null ? undefined : this.coupons().rows.get(row.couponId);
      const uses = coupon === undefined ? 0 : this.coupons().codes.rows.get(coupon.codeHash)!.uses;
      const isGivenBack = coupon !== undefined && coupon.cancelledAt !== null && uses === 0;
      return COUNTED_APOLOGY_STATUSES.includes(row.status) && !isGivenBack && match(row);
    });
    return Promise.resolve(rows.reduce((sum, row) => sum + row.amountMinor, 0n));
  }
  lockLimits() {
    return Promise.resolve();
  }
  usedOnOrder(_market: MarketContext, orderId: Id<'Order'>) {
    return this.counted((row) => row.orderId === orderId);
  }
  usedInMonth(_market: MarketContext, requestedBy: Id<'Account'>, localMonth: string) {
    return this.counted((row) => row.requestedBy === requestedBy && row.localMonth === localMonth);
  }
  findByIssueKey(_market: MarketContext, issueKey: string) {
    return Promise.resolve([...this.rows.values()].find((r) => r.issueKey === issueKey) ?? null);
  }
  async insert(market: MarketContext, apology: ApologyRecord) {
    if ((await this.findByIssueKey(market, apology.issueKey)) !== null) return 'duplicate' as const;
    this.rows.set(apology.id, apology);
    return 'inserted' as const;
  }
  find(_market: MarketContext, id: Id<'CouponApology'>) {
    return Promise.resolve(this.rows.get(id) ?? null);
  }
  findForUpdate(market: MarketContext, id: Id<'CouponApology'>) {
    return this.find(market, id);
  }
  decide(_market: MarketContext, id: Id<'CouponApology'>, decision: ApologyDecision) {
    this.rows.set(id, { ...this.rows.get(id)!, ...decision });
    return Promise.resolve();
  }
  listPending(_market: MarketContext, limit: number) {
    const all = [...this.rows.values()]
      .filter((row) => row.status === 'PENDING')
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    return Promise.resolve({ items: all.slice(0, limit), total: all.length });
  }
  ofCoupons(_market: MarketContext, couponIds: readonly Id<'Coupon'>[]) {
    return Promise.resolve(
      new Map(
        [...this.rows.values()].flatMap((row) =>
          row.couponId !== null && couponIds.includes(row.couponId)
            ? [[row.couponId, row] as const]
            : [],
        ),
      ),
    );
  }
  forgetCustomer(_market: MarketContext, accountId: Id<'Account'>, now: Temporal.Instant) {
    for (const row of this.rows.values()) {
      if (row.customerAccountId !== accountId) continue;
      const closed = row.status === 'PENDING' ? { status: 'CLOSED' as const, decidedAt: now } : {};
      this.rows.set(row.id, { ...row, ...closed, note: null });
    }
    return Promise.resolve();
  }
}

/** The Market's policy with gift limits nobody reaches, for tests that are not about them. */
export const withRoomyGiftLimits = (policy: PromotionsPolicy): PromotionsPolicy =>
  policyOf(
    (market) => {
      const own = policy.settings(market);
      const giftLimits = {
        perCustomerMonthlyMinor: 1_000_000_000_000n,
        monthlyPerStaffMinor: 1_000_000_000_000n,
      };
      return own === null ? null : { ...own, giftLimits };
    },
    (context) => policy.openTopics(context),
  );

/** The gift coupons in memory; the locks are the database test's. */
export class MemoryGiftCoupons implements GiftCouponRepository {
  readonly rows = new Map<string, GiftCouponRecord>();
  /** The coupons, to leave out one that was cancelled before its use. */
  constructor(private readonly coupons: () => MemoryCoupons = () => new MemoryCoupons()) {}
  private counted(match: (row: GiftCouponRecord) => boolean): Promise<bigint> {
    const rows = [...this.rows.values()].filter((row) => {
      const coupon = row.couponId === null ? undefined : this.coupons().rows.get(row.couponId);
      const uses = coupon === undefined ? 0 : this.coupons().codes.rows.get(coupon.codeHash)!.uses;
      const isGivenBack = coupon !== undefined && coupon.cancelledAt !== null && uses === 0;
      return COUNTED_APOLOGY_STATUSES.includes(row.status) && !isGivenBack && match(row);
    });
    return Promise.resolve(rows.reduce((sum, row) => sum + row.valueMinor, 0n));
  }
  lockLimits() {
    return Promise.resolve();
  }
  usedByCustomer(_market: MarketContext, accountId: Id<'Account'>, localMonth: string) {
    return this.counted(
      (row) => row.customerAccountId === accountId && row.localMonth === localMonth,
    );
  }
  usedInMonth(_market: MarketContext, requestedBy: Id<'Account'>, localMonth: string) {
    return this.counted((row) => row.requestedBy === requestedBy && row.localMonth === localMonth);
  }
  findByIssueKey(_market: MarketContext, issueKey: string) {
    return Promise.resolve([...this.rows.values()].find((r) => r.issueKey === issueKey) ?? null);
  }
  async insert(market: MarketContext, gift: GiftCouponRecord) {
    if ((await this.findByIssueKey(market, gift.issueKey)) !== null) return 'duplicate' as const;
    this.rows.set(gift.id, gift);
    return 'inserted' as const;
  }
  find(_market: MarketContext, id: Id<'GiftCoupon'>) {
    return Promise.resolve(this.rows.get(id) ?? null);
  }
  findForUpdate(market: MarketContext, id: Id<'GiftCoupon'>) {
    return this.find(market, id);
  }
  decide(_market: MarketContext, id: Id<'GiftCoupon'>, decision: GiftDecision) {
    this.rows.set(id, { ...this.rows.get(id)!, ...decision });
    return Promise.resolve();
  }
  listPending(_market: MarketContext, limit: number) {
    const all = [...this.rows.values()]
      .filter((row) => row.status === 'PENDING')
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    return Promise.resolve({ items: all.slice(0, limit), total: all.length });
  }
  forgetCustomer(_market: MarketContext, accountId: Id<'Account'>, now: Temporal.Instant) {
    for (const row of this.rows.values()) {
      if (row.customerAccountId !== accountId) continue;
      const closed = row.status === 'PENDING' ? { status: 'CLOSED' as const, decidedAt: now } : {};
      this.rows.set(row.id, { ...row, ...closed, note: null });
    }
    return Promise.resolve();
  }
}

export class MemoryPromotionApprovals implements PromotionApprovalRepository {
  /** The locks are the database test's. */
  lockMaker() {
    return Promise.resolve();
  }
  readonly rows: PromotionApprovalRecord[] = [];
  private change(match: (row: PromotionApprovalRecord) => boolean, to: object) {
    this.rows.forEach((row, at) => {
      if (row.status === 'PENDING' && match(row)) this.rows[at] = { ...row, ...to };
    });
    return Promise.resolve();
  }
  replaceOpen(_market: MarketContext, promotionId: Id<'Promotion'>, now: Temporal.Instant) {
    return this.change((r) => r.promotionId === promotionId, {
      status: 'REPLACED',
      decidedAt: now,
    });
  }
  insert(_market: MarketContext, entry: PromotionApprovalRecord) {
    this.rows.push(entry);
    return Promise.resolve();
  }
  find(_market: MarketContext, id: Id<'PromotionApproval'>) {
    return Promise.resolve(this.rows.find((row) => row.id === id) ?? null);
  }
  openOf(_market: MarketContext, promotionId: Id<'Promotion'>) {
    return Promise.resolve(
      this.rows.find((row) => row.promotionId === promotionId && row.status === 'PENDING') ?? null,
    );
  }
  requestersSinceApproval(_market: MarketContext, promotionId: Id<'Promotion'>) {
    const own = this.rows.filter((row) => row.promotionId === promotionId);
    const since = own.slice(own.findLastIndex((row) => row.status === 'APPROVED') + 1);
    return Promise.resolve([...new Set(since.map((row) => row.requestedBy))]);
  }
  decide(
    _market: MarketContext,
    id: Id<'PromotionApproval'>,
    status: 'APPROVED' | 'DECLINED',
    by: Id<'Account'>,
    now: Temporal.Instant,
  ) {
    return this.change((r) => r.id === id, { status, decidedBy: by, decidedAt: now });
  }
}

/** The orders an apology may be for; `known = false` is a read that failed or was refused. */
export class FakeApologyOrders implements ApologyOrders {
  readonly orders = new Map<string, ApologyOrderFacts>();
  known = true;
  read(_context: CallContext, orderId: Id<'Order'>) {
    return Promise.resolve(
      this.known
        ? { known: true as const, value: this.orders.get(orderId) ?? null }
        : { known: false as const },
    );
  }
}

/**
 * A repeatable code source: the n-th code is the n-th string over the alphabet in base-N counting
 * (so a test can name the codes it expects), or the next of `script` first. The hash is the real
 * SHA-256.
 */
export class FakeBatchCodeCrypto implements BatchCodeCrypto {
  /** False: the pepper is missing, as in a deployment without PROMOTIONS_CODE_PEPPER. */
  available = true;
  /** Codes handed out first, in order, before the counter takes over. */
  script: string[] = [];
  private counter = 0;
  readonly requests: { alphabet: string; length: number }[] = [];
  generate(alphabet: string, length: number): string {
    this.requests.push({ alphabet, length });
    const scripted = this.script.shift();
    if (scripted !== undefined) return scripted;
    let n = ++this.counter;
    let code = '';
    for (let i = 0; i < length; i++) {
      code = alphabet[n % alphabet.length]! + code;
      n = Math.floor(n / alphabet.length);
    }
    return code;
  }
  hash(code: string): string {
    return createHash('sha256').update(code, 'utf8').digest('hex');
  }
  referralCode(subject: string, alphabet: string, length: number): string {
    const digest = createHash('sha256').update(`referral-code|${subject}`, 'utf8').digest();
    let n = BigInt(`0x${digest.toString('hex')}`);
    const base = BigInt(alphabet.length);
    let code = '';
    for (let i = 0; i < length; i++) {
      code += alphabet[Number(n % base)];
      n /= base;
    }
    return code;
  }
  referralHash(code: string): string {
    return createHash('sha256').update(`referral-hash|${code}`, 'utf8').digest('hex');
  }
}

/** Groups [promotion, customer, money] rows as the stores' `usesByCustomer` do. */
function buyerUses(
  promotionIds: readonly Id<'Promotion'>[],
  rows: readonly (readonly [string | null, string | null, bigint])[],
): ReadonlyMap<Id<'Promotion'>, readonly BuyerUse[]> {
  const uses = new Map<Id<'Promotion'>, BuyerUse[]>();
  for (const id of promotionIds) {
    const own = rows.filter(([promotionId]) => promotionId === id);
    const buyers = [...new Set(own.map(([, customer]) => customer))];
    if (own.length === 0) continue;
    uses.set(
      id,
      buyers.map((buyer) => {
        const amounts = own
          .filter(([, customer]) => customer === buyer)
          .map(([, , money]) => money);
        return { receivedMinor: amounts.reduce((a, b) => a + b, 0n), uses: amounts.length };
      }),
    );
  }
  return uses;
}

/**
 * The redemptions of orders (package T2), in memory. Linked to a {@link MemoryPromotions} (its usage
 * rows) and a {@link MemoryBatchCodes} when a test gives them; otherwise the counters and codes are
 * not kept. Locks are no-ops (one test runs one call at a time).
 */
export class MemoryRedemptions implements RedemptionRepository {
  readonly rows: RedemptionRecord[] = [];
  usesByCustomer(_market: MarketContext, promotionIds: readonly Id<'Promotion'>[]) {
    const live = this.rows.filter((row) => row.status !== 'RELEASED');
    return Promise.resolve(
      buyerUses(
        promotionIds,
        live.map((row) => [row.promotionId, row.customerAccountId, row.platformShare]),
      ),
    );
  }
  /** Set by a test to make {@link discountCost} throw (a store failure). */
  failDiscountCost = false;
  /**
   * The store's grouped read in memory. One fake holds one Market and tenant, so `_market` is not
   * matched against the rows (the database test covers the tenant and Market filters).
   */
  discountCost(
    _market: MarketContext,
    currency: string,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ) {
    if (this.failDiscountCost) return Promise.reject(new Error('store down'));
    const groups = new Map<string, DiscountCostGroup>();
    for (const row of this.rows) {
      if (row.confirmedAt === null || row.currency !== currency) continue;
      if (Temporal.Instant.compare(row.confirmedAt, window.from) < 0) continue;
      if (Temporal.Instant.compare(row.confirmedAt, window.to) >= 0) continue;
      const key = `${row.kind}|${row.status}|${row.promotionId ?? ''}`;
      const type = row.promotionId === null ? '' : (this.types.get(row.promotionId) ?? '');
      const group = groups.get(key) ?? {
        kind: row.kind,
        status: row.status,
        code: codeKindOf(type, null),
        rows: 0,
        amount: 0n,
        platformShare: 0n,
        sellerShare: 0n,
      };
      groups.set(key, {
        ...group,
        rows: group.rows + 1,
        amount: group.amount + row.amount,
        platformShare: group.platformShare + row.platformShare,
        sellerShare: group.sellerShare + row.sellerShare,
      });
    }
    return Promise.resolve(discountCostOf([...groups.values()]));
  }
  /** Promotion types by id, for {@link discountCost} (a test sets them). */
  readonly types = new Map<string, string>();
  /** Promotion names by id, for {@link forCustomer} (a test sets them). */
  readonly names = new Map<string, string>();
  forCustomer(
    _market: MarketContext,
    customerAccountId: Id<'Account'>,
    limit: number,
    after: UsageCursor | null,
  ) {
    const newestFirst = (a: RedemptionRecord, b: RedemptionRecord) =>
      Temporal.Instant.compare(b.reservedAt, a.reservedAt) ||
      (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
    const rows = this.rows
      .filter((row) => row.kind !== 'ORDER' && row.customerAccountId === customerAccountId)
      .filter(
        (row) =>
          after === null ||
          Temporal.Instant.compare(row.reservedAt, after.reservedAt) < 0 ||
          (Temporal.Instant.compare(row.reservedAt, after.reservedAt) === 0 && row.id < after.id),
      )
      .sort(newestFirst)
      .slice(0, limit);
    return Promise.resolve(
      rows.map((record) => ({
        record,
        promotionName:
          record.promotionId === null ? null : (this.names.get(record.promotionId) ?? null),
      })),
    );
  }
  /** The rows of the discounts, without the orders' head rows. */
  get discounts(): RedemptionRecord[] {
    return this.rows.filter((row) => row.kind !== 'ORDER');
  }
  marketLocked = 0;
  constructor(
    private readonly promotions?: MemoryPromotions,
    private readonly codes?: MemoryBatchCodes,
  ) {}
  forOrder(_market: MarketContext, orderId: Id<'Order'>) {
    return Promise.resolve(this.rows.filter((row) => row.orderId === orderId));
  }
  insertMany(_market: MarketContext, records: readonly RedemptionRecord[]) {
    for (const record of records) {
      if (
        this.rows.some(
          (row) => row.orderId === record.orderId && row.promotionKey === record.promotionKey,
        )
      ) {
        throw new RedemptionTakenError();
      }
    }
    this.rows.push(...records);
    return Promise.resolve();
  }
  /** What each discount took per seller, with its order (written after the redemptions). */
  readonly sellerShares: (RedemptionSellerShare & { orderId: string; currency: string })[] = [];
  insertSellerShares(
    _market: MarketContext,
    order: { readonly orderId: string; readonly currency: string },
    shares: readonly RedemptionSellerShare[],
  ) {
    for (const share of shares) {
      const known = this.rows.some(
        (row) => row.orderId === order.orderId && row.promotionKey === share.promotionKey,
      );
      if (!known) throw new Error('foreign key violation: redemption_seller_shares');
      this.sellerShares.push({ ...share, ...order });
    }
    return Promise.resolve();
  }
  markReleased(
    market: MarketContext,
    orderId: Id<'Order'>,
    id: string,
    reason: ReleaseReason,
    at: Temporal.Instant,
  ) {
    if (this.rows.some((row) => row.orderId === orderId && row.promotionKey === 'order')) {
      return Promise.resolve();
    }
    this.rows.push({
      id,
      orderId,
      promotionKey: 'order',
      promotionId: null,
      kind: 'ORDER',
      customerAccountId: null,
      codeHash: null,
      currency: null,
      amount: 0n,
      sellerShare: 0n,
      platformShare: 0n,
      units: null,
      budgetMonth: null,
      status: 'RELEASED',
      releaseReason: reason,
      reservedAt: at,
      confirmedAt: null,
      releasedAt: at,
    });
    return Promise.resolve();
  }
  customerFirstOrders(_market: MarketContext, customerAccountId: Id<'Account'>) {
    return Promise.resolve(
      this.live().filter(
        (row) => row.kind === 'FIRST_ORDER' && row.customerAccountId === customerAccountId,
      ).length,
    );
  }
  confirm(_market: MarketContext, orderId: Id<'Order'>, at: Temporal.Instant) {
    let moved = 0;
    this.rows.forEach((row, index) => {
      if (row.orderId === orderId && row.status === 'RESERVED') {
        this.rows[index] = { ...row, status: 'CONFIRMED', confirmedAt: at };
        moved += 1;
      }
    });
    return Promise.resolve(moved);
  }
  release(
    _market: MarketContext,
    orderId: Id<'Order'>,
    reason: ReleaseReason,
    at: Temporal.Instant,
    includeConfirmed: boolean,
  ) {
    const released: RedemptionRecord[] = [];
    this.rows.forEach((row, index) => {
      const holds = row.status === 'RESERVED' || (includeConfirmed && row.status === 'CONFIRMED');
      if (row.orderId === orderId && holds) {
        released.push(row);
        this.rows[index] = { ...row, status: 'RELEASED', releaseReason: reason, releasedAt: at };
      }
    });
    return Promise.resolve(released);
  }
  lockUsage() {
    return Promise.resolve();
  }
  lockMarket() {
    this.marketLocked += 1;
    return Promise.resolve(true);
  }
  addUsage(_market: MarketContext, deltas: readonly UsageDelta[]) {
    if (this.promotions === undefined) return Promise.resolve();
    for (const delta of deltas) {
      const usage = this.promotions.usage.get(delta.promotionId);
      if (usage === undefined) throw new Error('promotions.usage row missing');
      const next = {
        usesCount: usage.usesCount + delta.uses,
        spentMinor: usage.spentMinor + delta.spent,
        sellerShareMinor: usage.sellerShareMinor + delta.sellerShare,
        platformShareMinor: usage.platformShareMinor + delta.platformShare,
      };
      if (next.usesCount < 0 || next.spentMinor < 0n) throw new Error('usage below zero');
      this.promotions.usage.set(delta.promotionId, next);
    }
    return Promise.resolve();
  }
  private live() {
    return this.rows.filter((row) => row.status !== 'RELEASED');
  }
  customerUses(
    _market: MarketContext,
    customerAccountId: Id<'Account'>,
    promotionIds: readonly Id<'Promotion'>[],
  ) {
    const uses = new Map<Id<'Promotion'>, number>();
    for (const row of this.live()) {
      if (row.customerAccountId !== customerAccountId || row.promotionId === null) continue;
      const id = row.promotionId as Id<'Promotion'>;
      if (!promotionIds.includes(id)) continue;
      uses.set(id, (uses.get(id) ?? 0) + 1);
    }
    return Promise.resolve(uses as ReadonlyMap<Id<'Promotion'>, number>);
  }
  unitsSold(_market: MarketContext, promotionIds: readonly Id<'Promotion'>[]) {
    const sold = new Map<Id<'Promotion'>, number>(promotionIds.map((id) => [id, 0]));
    for (const row of this.live()) {
      const id = row.promotionId as Id<'Promotion'> | null;
      if (id !== null && sold.has(id) && row.units !== null)
        sold.set(id, sold.get(id)! + row.units);
    }
    return Promise.resolve(sold as ReadonlyMap<Id<'Promotion'>, number>);
  }
  firstOrderSpent(_market: MarketContext, budgetMonth: string) {
    return Promise.resolve(
      this.live()
        .filter((row) => row.kind === 'FIRST_ORDER' && row.budgetMonth === budgetMonth)
        .reduce((sum, row) => sum + row.amount, 0n),
    );
  }
  claimCode(
    _market: MarketContext,
    codeHash: string,
    orderId: Id<'Order'>,
    customerAccountId: Id<'Account'>,
  ) {
    return Promise.resolve(this.codes?.take(codeHash, orderId, customerAccountId) ?? true);
  }
  confirmCodeUse() {
    return Promise.resolve();
  }
  unclaimCode(_market: MarketContext, _codeHash: string, orderId: Id<'Order'>) {
    this.codes?.giveBack(orderId);
    return Promise.resolve();
  }
  staleReservations(
    _market: MarketContext,
    before: Temporal.Instant,
    limit: number,
    after: Id<'Order'> | null,
  ) {
    const ids = [
      ...new Set(
        this.rows
          .filter(
            (row) =>
              row.status === 'RESERVED' && Temporal.Instant.compare(row.reservedAt, before) < 0,
          )
          .map((row) => row.orderId as Id<'Order'>),
      ),
    ]
      .filter((id) => after === null || id > after)
      .sort();
    return Promise.resolve(ids.slice(0, limit));
  }
}

/** The units-sold counter of flash sales: unknown (null) until a test says otherwise. */
export class FakeFlashSales implements FlashSales {
  sold: Map<Id<'Promotion'>, number> | null = null;
  soldUnits() {
    return Promise.resolve(this.sold as ReadonlyMap<Id<'Promotion'>, number> | null);
  }
}

// ---------------------------------------------------------------------------------------------
// Phase 3: facts of other modules, the wallet, credits and referrals.
// ---------------------------------------------------------------------------------------------

/** When customers last ordered: unknown until a test says otherwise (the real adapter's answer). */
export class FakeCustomerOrderHistory implements CustomerOrderHistory {
  readonly lastOrder = new Map<Id<'Account'>, Temporal.Instant | null>();
  /** True: every read fails (unknown). */
  broken = false;
  /** Throws instead of answering. */
  throws = false;
  reads = 0;
  lastOrderAt(_context: CallContext, accountId: Id<'Account'>) {
    this.reads += 1;
    if (this.throws) return Promise.reject(new Error('orders unreachable'));
    if (this.broken || !this.lastOrder.has(accountId)) {
      return Promise.resolve({ known: false } as Known<Temporal.Instant | null>);
    }
    return Promise.resolve({
      known: true,
      value: this.lastOrder.get(accountId)!,
    } as Known<Temporal.Instant | null>);
  }
  /** Orders per shop, `account:seller`: a customer without a `shopsRead` entry is unknown. */
  readonly lastOrderAtShop = new Map<string, Temporal.Instant>();
  readonly shopsRead = new Set<Id<'Account'>>();
  readonly shopsAsked: (readonly Id<'Seller'>[])[] = [];
  lastOrdersWith(
    _context: CallContext,
    accountId: Id<'Account'>,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Known<ReadonlyMap<Id<'Seller'>, Temporal.Instant | null>>> {
    this.shopsAsked.push(sellerIds);
    if (this.throws) return Promise.reject(new Error('orders unreachable'));
    if (this.broken || !this.shopsRead.has(accountId)) return Promise.resolve({ known: false });
    return Promise.resolve({
      known: true,
      value: new Map(
        sellerIds.map((sellerId) => [
          sellerId,
          this.lastOrderAtShop.get(`${accountId}:${sellerId}`) ?? null,
        ]),
      ),
    });
  }
}

/** Certification's terms for a name: the ones a test sets; `broken` could not be asked. */
export class FakeNameClaimCheck implements NameClaimCheck {
  terms: readonly string[] = ['halal'];
  broken = false;
  readonly asked: string[] = [];
  holdsClaim(_context: CallContext, name: string): Promise<boolean | null> {
    this.asked.push(name);
    if (this.broken) return Promise.resolve(null);
    return Promise.resolve(this.terms.some((term) => name.toLowerCase().includes(term)));
  }
}

/** Which goods the categories, brands and collections of a test stand for; `broken` is unknown. */
export class FakeGoodsGroups implements GoodsGroups {
  readonly products = new Map<string, CatalogGroups>();
  readonly lists = new Map<string, readonly string[]>();
  broken = false;
  throws = false;
  catalogReads = 0;
  collectionReads = 0;
  #answer<V>(value: ReadonlyMap<string, V>): Promise<Known<ReadonlyMap<string, V>>> {
    if (this.throws) return Promise.reject(new Error('catalog unreachable'));
    return Promise.resolve(this.broken ? { known: false } : { known: true, value });
  }
  catalogGroups(_context: CallContext, productIds: readonly Id<'Product'>[]) {
    this.catalogReads += 1;
    return this.#answer(
      new Map([...this.products].filter(([id]) => (productIds as readonly string[]).includes(id))),
    );
  }
  collections(_context: CallContext, collectionIds: readonly Id<'StorefrontShowcase'>[]) {
    this.collectionReads += 1;
    return this.#answer(
      new Map([...this.lists].filter(([id]) => (collectionIds as readonly string[]).includes(id))),
    );
  }
}

/** Which sellers a customer follows: unknown until a test says otherwise. */
/** Manual customer groups as the quote reads them: unknown unless a test puts the customer in. */
/** Whose exclusive customer each account is; `broken` answers unknown, `throws` rejects. */
export class FakeExclusiveCustomers implements ExclusiveCustomers {
  readonly sellers = new Map<string, Id<'Seller'>>();
  broken = false;
  throws = false;
  reads = 0;
  exclusiveSellerOf(_context: CallContext, accountId: Id<'Account'>) {
    this.reads += 1;
    if (this.throws) return Promise.reject(new Error('customers unreachable'));
    if (this.broken) return Promise.resolve({ known: false } as Known<Id<'Seller'> | null>);
    return Promise.resolve({
      known: true,
      value: this.sellers.get(accountId) ?? null,
    } as Known<Id<'Seller'> | null>);
  }
}

export class FakeGroupMembership implements CustomerGroupMembership {
  readonly members = new Map<string, Set<Id<'Account'>>>();
  broken = false;
  throws = false;
  reads = 0;
  isMember(_context: CallContext, groupId: string, accountId: Id<'Account'>) {
    this.reads += 1;
    if (this.throws) return Promise.reject(new Error('customers unreachable'));
    if (this.broken) return Promise.resolve({ known: false } as Known<boolean>);
    return Promise.resolve({
      known: true,
      value: this.members.get(groupId)?.has(accountId) ?? false,
    } as Known<boolean>);
  }
}

export class FakeStoreFollows implements StoreFollows {
  readonly follows = new Map<Id<'Account'>, Id<'Seller'>[]>();
  broken = false;
  throws = false;
  reads = 0;
  followedAmong(
    _context: CallContext,
    accountId: Id<'Account'>,
    sellerIds: readonly Id<'Seller'>[],
  ) {
    this.reads += 1;
    if (this.throws) return Promise.reject(new Error('follows unreachable'));
    const followed = this.follows.get(accountId);
    if (this.broken || followed === undefined) {
      return Promise.resolve({ known: false } as Known<readonly Id<'Seller'>[]>);
    }
    return Promise.resolve({
      known: true,
      value: sellerIds.filter((s) => followed.includes(s)),
    } as Known<readonly Id<'Seller'>[]>);
  }
}

/** The facts of delivered seller orders, by seller order id; unknown for any other. */
export class FakeOrderFacts implements DeliveredOrderFacts {
  readonly orders = new Map<string, DeliveredSellerOrderFacts>();
  reads = 0;
  /** `goodsKeptSettled` defaults to `goodsPaid` (every refund so far succeeded). */
  add(
    facts: Omit<DeliveredSellerOrderFacts, 'goodsKeptSettled'> & {
      readonly goodsKeptSettled?: DeliveredSellerOrderFacts['goodsKeptSettled'];
    },
  ): void {
    this.orders.set(facts.sellerOrderId, {
      ...facts,
      goodsKeptSettled: facts.goodsKeptSettled ?? facts.goodsPaid,
    });
  }
  read(_context: CallContext, request: { readonly sellerOrderId: Id<'SellerOrder'> }) {
    this.reads += 1;
    const facts = this.orders.get(request.sellerOrderId);
    const answer: Known<DeliveredSellerOrderFacts> =
      facts === undefined ? { known: false } : { known: true, value: facts };
    return Promise.resolve(answer);
  }
}

/** The payout release of each seller order; by default every seller order is released already. */
export class FakePayoutAnchors implements PayoutAnchors {
  readonly anchors = new Map<string, { sellerId: Id<'Seller'>; eligibleAt: Temporal.Instant }>();
  /** Seller orders a payout hold covers now, and those a chargeback took. */
  readonly held = new Set<string>();
  readonly disputesLost = new Set<string>();
  /** The release of a seller order with no anchor of its own (null: unknown, so a retry). */
  fallback: Temporal.Instant | null = Temporal.Instant.from('2000-01-01T00:00:00Z');
  broken = false;
  reads = 0;
  anchorOf(_context: CallContext, sellerOrderId: Id<'SellerOrder'>) {
    this.reads += 1;
    const own = this.anchors.get(sellerOrderId);
    const seller = this.sellerOf(sellerOrderId);
    const value =
      own ??
      (this.fallback === null || seller === undefined
        ? null
        : { sellerId: seller, eligibleAt: this.fallback });
    if (this.broken || value === null) return Promise.resolve({ known: false } as const);
    return Promise.resolve({
      known: true as const,
      value: {
        ...value,
        onHold: this.held.has(sellerOrderId),
        disputeLost: this.disputesLost.has(sellerOrderId),
      },
    });
  }
  /** Who sells a seller order with no anchor of its own (the order facts' seller, by default). */
  sellerOf: (sellerOrderId: Id<'SellerOrder'>) => Id<'Seller'> | undefined = () => undefined;
}

/** The seller ledger: one entry per credit, as the real one answers a repeat as already recorded. */
export class FakeSellerCashbackLedger implements SellerCashbackLedger {
  readonly entries: Parameters<SellerCashbackLedger['record']>[1][] = [];
  /** Refuse every call while set (the ledger down or refusing). */
  fails = false;
  calls = 0;
  record(_context: CallContext, cashback: Parameters<SellerCashbackLedger['record']>[1]) {
    this.calls += 1;
    if (this.fails) return Promise.resolve(false);
    if (!this.entries.some((e) => e.creditId === cashback.creditId)) this.entries.push(cashback);
    return Promise.resolve(true);
  }
  readonly returns: Parameters<SellerCashbackLedger['recordReturn']>[1][] = [];
  recordReturn(
    _context: CallContext,
    returned: Parameters<SellerCashbackLedger['recordReturn']>[1],
  ) {
    this.calls += 1;
    if (this.fails) return Promise.resolve(false);
    if (!this.returns.some((e) => e.clawbackId === returned.clawbackId))
      this.returns.push(returned);
    return Promise.resolve(true);
  }
}

const CLEAR: ReferralMatches = { address: 'different', phone: 'different', card: 'different' };

export class FakeReferralSignals implements ReferralSignals {
  matches: ReferralMatches = CLEAR;
  calls = 0;
  /** What the order shares with another friend of the referrer, by that friend's account. */
  readonly friends = new Map<string, Partial<ReferralMatches>>();
  /** The accounts that are friends here: they share nothing unless `friends` says so. */
  isFriend: (accountId: Id<'Account'>) => boolean = () => false;
  compare(...[, { otherAccountId }]: Parameters<ReferralSignals['compare']>) {
    this.calls += 1;
    return Promise.resolve(
      this.isFriend(otherAccountId)
        ? { ...CLEAR, ...this.friends.get(otherAccountId) }
        : this.matches,
    );
  }
}

/** The wallet: one journal per idempotency key, as the real one answers a repeat with the first result. */
export class FakeWalletCredit implements WalletCredit {
  readonly grants: {
    readonly accountId: Id<'Account'>;
    readonly amount: Money;
    readonly orderId: Id<'Order'> | null;
    readonly idempotencyKey: string;
  }[] = [];
  readonly journals = new Map<string, string>();
  /** The failure to answer next (once), or for every call while `always` is set. */
  failure: WalletCreditFailure | null = null;
  always = false;
  /** Decides per request (before `failure`): a failure to answer, or null to go on. */
  failWhen: ((request: { readonly idempotencyKey: string }) => WalletCreditFailure | null) | null =
    null;
  /** Every call, including the refused ones. */
  calls = 0;
  grant(
    _context: CallContext,
    request: {
      readonly accountId: Id<'Account'>;
      readonly amount: Money;
      readonly orderId: Id<'Order'> | null;
      readonly idempotencyKey: string;
    },
  ): Promise<Result<{ readonly journalId: string }, WalletCreditFailure>> {
    this.calls += 1;
    const scripted = this.failWhen?.(request) ?? null;
    if (scripted !== null) return Promise.resolve(err(scripted));
    if (this.failure !== null) {
      const failure = this.failure;
      if (!this.always) this.failure = null;
      return Promise.resolve(err(failure));
    }
    let journal = this.journals.get(request.idempotencyKey);
    if (journal === undefined) {
      journal = `01990000-0000-7000-8000-${(0xa00000 + this.journals.size + 1).toString(16).padStart(12, '0')}`;
      this.journals.set(request.idempotencyKey, journal);
      this.grants.push(request);
    }
    return Promise.resolve({ ok: true, value: { journalId: journal } } as const);
  }
  /** What the customer spent of each grant (by its journal): not taken back. */
  readonly spent = new Map<string, bigint>();
  readonly clawbacks = new Map<
    string,
    { readonly grantJournalId: string; readonly asked: bigint; readonly taken: bigint }
  >();
  clawBack(
    _context: CallContext,
    request: Parameters<WalletCredit['clawBack']>[1],
  ): ReturnType<WalletCredit['clawBack']> {
    this.calls += 1;
    const scripted = this.failWhen?.(request) ?? null;
    if (scripted !== null) return Promise.resolve(err(scripted));
    if (this.failure !== null) {
      const failure = this.failure;
      if (!this.always) this.failure = null;
      return Promise.resolve(err(failure));
    }
    const answer = (taken: bigint, n: number) =>
      Promise.resolve(
        ok({
          journalId:
            taken === 0n
              ? null
              : `01990000-0000-7000-8000-${(0xb00000 + n).toString(16).padStart(12, '0')}`,
          clawedBack: taken,
        }),
      );
    const seen = this.clawbacks.get(request.idempotencyKey);
    if (seen !== undefined)
      return answer(seen.taken, [...this.clawbacks.keys()].indexOf(request.idempotencyKey) + 1);
    const key = [...this.journals.entries()].find(([, j]) => j === request.grantJournalId)?.[0];
    const grant = this.grants.find((g) => g.idempotencyKey === key);
    if (grant === undefined)
      return Promise.resolve(err({ retry: false, code: 'wallet.not-found' }));
    const before = [...this.clawbacks.values()]
      .filter((c) => c.grantJournalId === request.grantJournalId)
      .reduce((sum, c) => sum + c.taken, 0n);
    const left = grant.amount.amount - (this.spent.get(request.grantJournalId) ?? 0n) - before;
    const taken = left <= 0n ? 0n : left < request.amount.amount ? left : request.amount.amount;
    this.clawbacks.set(request.idempotencyKey, {
      grantJournalId: request.grantJournalId,
      asked: request.amount.amount,
      taken,
    });
    return answer(taken, this.clawbacks.size);
  }
  /** What admins took back, by the id of the take-back; `takeBacksKnown` false: the wallet is down. */
  readonly takeBacks = new Map<string, WalletTakeBack>();
  takeBacksKnown = true;
  takenBack(
    _context: CallContext,
    id: Id<'WalletCreditSettlement'>,
  ): ReturnType<WalletCredit['takenBack']> {
    return Promise.resolve(
      this.takeBacksKnown
        ? { known: true, value: this.takeBacks.get(id) ?? null }
        : { known: false },
    );
  }
  takenBackOfGrant(
    _context: CallContext,
    grantJournalId: string,
  ): ReturnType<WalletCredit['takenBackOfGrant']> {
    const of = [...this.takeBacks.values()].filter((t) => t.grantJournalId === grantJournalId);
    return Promise.resolve(
      this.takeBacksKnown
        ? { known: true, value: of.reduce((sum, taken) => sum + taken.amount.amount, 0n) }
        : { known: false },
    );
  }
}

/**
 * Credits in memory: unique per kind and source and per idempotency key, like the table; the real
 * credits and the RECORDED notes each have their own slots (the partial unique indexes).
 */
export class MemoryCredits implements CreditRepository {
  readonly rows = new Map<Id<'PromotionCredit'>, CreditRecord>();
  referrerCreditTotal(
    _market: MarketContext,
    promotionId: Id<'Promotion'>,
    referrerAccountId: Id<'Account'>,
  ) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (c) =>
            c.promotionId === promotionId &&
            c.recipientAccountId === referrerAccountId &&
            c.kind === 'REFERRER_REWARD' &&
            c.status === 'GRANTED',
        )
        .reduce((sum, c) => sum + c.amountMinor - this.#clawed(c.id), 0n),
    );
  }
  #clawed(id: string): bigint {
    return this.clawbacks
      .filter((c) => c.creditId === id && c.status === 'DONE')
      .reduce((sum, c) => sum + (c.clawedMinor ?? 0n), 0n);
  }
  clawedBackOf(_market: MarketContext, ids: readonly Id<'PromotionCredit'>[]) {
    return Promise.resolve(new Map(ids.map((id) => [id as string, this.#clawed(id)])));
  }
  findByWalletJournal(_market: MarketContext, recipient: Id<'Account'>, journalId: string) {
    return Promise.resolve(
      [...this.rows.values()].find(
        (c) => c.recipientAccountId === recipient && c.walletJournalId === journalId,
      ) ?? null,
    );
  }
  readonly clawbacks: ClawbackRecord[] = [];
  listClawbacks(_market: MarketContext, creditId: Id<'PromotionCredit'>) {
    return Promise.resolve(
      this.clawbacks.filter((c) => c.creditId === creditId).sort((a, b) => a.seq - b.seq),
    );
  }
  insertClawback(_market: MarketContext, record: ClawbackRecord) {
    const clash = this.clawbacks.some(
      (c) =>
        (record.takeBackId !== null && c.takeBackId === record.takeBackId) ||
        (c.creditId === record.creditId &&
          ((record.refundId !== null && c.refundId === record.refundId) || c.seq === record.seq)),
    );
    if (clash) return Promise.resolve('duplicate' as const);
    this.clawbacks.push({
      ...record,
      status: 'PENDING',
      clawedMinor: null,
      walletJournalId: null,
      settledAt: null,
    });
    return Promise.resolve('inserted' as const);
  }
  settleClawback(
    _market: MarketContext,
    id: Id<'CreditClawback'>,
    result: { readonly clawedMinor: bigint; readonly walletJournalId: string | null },
    at: Temporal.Instant,
  ) {
    const index = this.clawbacks.findIndex((c) => c.id === id && c.status === 'PENDING');
    if (index < 0) return Promise.resolve(false);
    this.clawbacks[index] = {
      ...this.clawbacks[index]!,
      status: 'DONE',
      clawedMinor: result.clawedMinor,
      walletJournalId: result.walletJournalId,
      settledAt: at,
    };
    return Promise.resolve(true);
  }
  insert(_market: MarketContext, record: CreditRecord) {
    const recorded = record.status === 'RECORDED';
    const clash = [...this.rows.values()].some(
      (r) =>
        (r.status === 'RECORDED') === recorded &&
        ((r.kind === record.kind && r.sourceId === record.sourceId) ||
          r.idempotencyKey === record.idempotencyKey),
    );
    if (clash) return Promise.resolve('duplicate' as const);
    this.rows.set(record.id, record);
    return Promise.resolve('inserted' as const);
  }
  findBySource(_market: MarketContext, kind: CreditKind, sourceId: string) {
    const found = [...this.rows.values()].filter((r) => r.kind === kind && r.sourceId === sourceId);
    return Promise.resolve(found.find((r) => r.status !== 'RECORDED') ?? found[0] ?? null);
  }
  settle(
    _market: MarketContext,
    id: Id<'PromotionCredit'>,
    result:
      | { readonly status: 'GRANTED'; readonly walletJournalId: string }
      | { readonly status: 'FAILED'; readonly failureCode: string },
    at: Temporal.Instant,
  ) {
    const row = this.rows.get(id);
    if (row === undefined || row.status !== 'PENDING') return Promise.resolve(false);
    this.rows.set(id, {
      ...row,
      status: result.status,
      walletJournalId: result.status === 'GRANTED' ? result.walletJournalId : null,
      failureCode: result.status === 'FAILED' ? result.failureCode : null,
      settledAt: at,
    });
    return Promise.resolve(true);
  }
  listDue(
    _market: MarketContext,
    now: Temporal.Instant,
    stalledBefore: Temporal.Instant,
    limit: number,
  ) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (r) =>
            r.status === 'PENDING' &&
            (r.grantAfter === null
              ? r.createdAt.epochMilliseconds <= stalledBefore.epochMilliseconds
              : r.grantAfter.epochMilliseconds <= now.epochMilliseconds),
        )
        .sort(
          (a, b) =>
            a.createdAt.epochMilliseconds - b.createdAt.epochMilliseconds ||
            (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        )
        .slice(0, limit),
    );
  }
  fixAmount(_market: MarketContext, id: Id<'PromotionCredit'>, amountMinor: bigint) {
    const row = this.rows.get(id);
    if (
      row === undefined ||
      row.status !== 'PENDING' ||
      row.grantAfter === null ||
      amountMinor > row.amountMinor ||
      amountMinor < 1n
    ) {
      return Promise.resolve(false);
    }
    this.rows.set(id, { ...row, amountMinor, grantAfter: null });
    return Promise.resolve(true);
  }
  postpone(_market: MarketContext, id: Id<'PromotionCredit'>, until: Temporal.Instant) {
    const row = this.rows.get(id);
    if (
      row === undefined ||
      row.status !== 'PENDING' ||
      row.grantAfter === null ||
      row.grantAfter.epochMilliseconds >= until.epochMilliseconds
    ) {
      return Promise.resolve(false);
    }
    this.rows.set(id, { ...row, grantAfter: until });
    return Promise.resolve(true);
  }
  reservedTotal(_market: MarketContext, promotionId: Id<'Promotion'>) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (r) =>
            r.promotionId === promotionId && (r.status === 'PENDING' || r.status === 'GRANTED'),
        )
        .reduce((sum, r) => sum + r.amountMinor, 0n),
    );
  }
  countLive(_market: MarketContext, promotionId: Id<'Promotion'>, recipient?: Id<'Account'>) {
    return Promise.resolve(
      [...this.rows.values()].filter(
        (r) =>
          r.promotionId === promotionId &&
          (r.status === 'PENDING' || r.status === 'GRANTED') &&
          (recipient === undefined || r.recipientAccountId === recipient),
      ).length,
    );
  }
  creditedForOrder(_market: MarketContext, orderId: Id<'Order'>, kind: CreditKind) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (r) =>
            r.orderId === orderId &&
            r.kind === kind &&
            (r.status === 'PENDING' || r.status === 'GRANTED'),
        )
        .reduce((sum, r) => sum + r.amountMinor, 0n),
    );
  }
  listForPromotion(
    _market: MarketContext,
    promotionId: Id<'Promotion'>,
    limit: number,
    after?: CreditCursor,
  ) {
    const newestFirst = (a: CreditRecord, b: CreditRecord) =>
      b.createdAt.epochMilliseconds - a.createdAt.epochMilliseconds ||
      (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
    return Promise.resolve(
      [...this.rows.values()]
        .filter((r) => r.promotionId === promotionId)
        .sort(newestFirst)
        .filter(
          (r) =>
            after === undefined ||
            r.createdAt.epochMilliseconds < after.createdAt.epochMilliseconds ||
            (r.createdAt.epochMilliseconds === after.createdAt.epochMilliseconds &&
              r.id < after.id),
        )
        .slice(0, limit),
    );
  }
  listWaitingCashback(
    _market: MarketContext,
    recipient: Id<'Account'>,
    limit: number,
    orderId?: Id<'Order'>,
  ) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (r) =>
            r.recipientAccountId === recipient &&
            r.kind === 'CASHBACK' &&
            r.status === 'PENDING' &&
            (orderId === undefined || r.orderId === orderId),
        )
        .sort(
          (a, b) =>
            b.createdAt.epochMilliseconds - a.createdAt.epochMilliseconds ||
            (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
        )
        .slice(0, limit),
    );
  }

  listForRecipient(
    _market: MarketContext,
    recipient: Id<'Account'>,
    limit: number,
    after?: CreditCursor,
  ) {
    const newestFirst = (a: CreditRecord, b: CreditRecord) =>
      b.createdAt.epochMilliseconds - a.createdAt.epochMilliseconds ||
      (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
    return Promise.resolve(
      [...this.rows.values()]
        .filter((r) => r.recipientAccountId === recipient)
        .sort(newestFirst)
        .filter(
          (r) =>
            after === undefined ||
            r.createdAt.epochMilliseconds < after.createdAt.epochMilliseconds ||
            (r.createdAt.epochMilliseconds === after.createdAt.epochMilliseconds &&
              r.id < after.id),
        )
        .slice(0, limit),
    );
  }
}

/** Referral codes and referrals in memory: one code per customer, one referral per new customer. */
export class MemoryReferrals implements ReferralRepository {
  readonly codes = new Map<Id<'Account'>, ReferralCodeRecord>();
  readonly rows = new Map<Id<'Referral'>, ReferralRecord>();
  findCode(_market: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(this.codes.get(accountId) ?? null);
  }
  findCodeByHash(_market: MarketContext, codeHash: string) {
    return Promise.resolve([...this.codes.values()].find((c) => c.codeHash === codeHash) ?? null);
  }
  insertCode(_market: MarketContext, record: ReferralCodeRecord) {
    if (
      this.codes.has(record.accountId) ||
      [...this.codes.values()].some((c) => c.codeHash === record.codeHash)
    ) {
      return Promise.resolve('duplicate' as const);
    }
    this.codes.set(record.accountId, record);
    return Promise.resolve('inserted' as const);
  }
  findQualifiedBySellerOrder(_market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    return Promise.resolve(
      [...this.rows.values()].find(
        (r) => r.status === 'QUALIFIED' && r.qualifyingSellerOrderId === sellerOrderId,
      ) ?? null,
    );
  }
  findByReferee(_market: MarketContext, refereeAccountId: Id<'Account'>) {
    return Promise.resolve(
      [...this.rows.values()].find((r) => r.refereeAccountId === refereeAccountId) ?? null,
    );
  }
  listAfter(_market: MarketContext, after: Id<'Account'> | null, limit: number) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter((r) => after === null || r.refereeAccountId > after)
        .sort((a, b) => (a.refereeAccountId < b.refereeAccountId ? -1 : 1))
        .slice(0, limit),
    );
  }
  insert(_market: MarketContext, record: ReferralRecord) {
    if ([...this.rows.values()].some((r) => r.refereeAccountId === record.refereeAccountId)) {
      return Promise.resolve('duplicate' as const);
    }
    this.rows.set(record.id, record);
    return Promise.resolve('inserted' as const);
  }
  decide(
    _market: MarketContext,
    id: Id<'Referral'>,
    decision: ReferralDecision,
    at: Temporal.Instant,
    from: 'PENDING' | 'WAITING',
  ) {
    const row = this.rows.get(id);
    if (row?.status !== from) return Promise.resolve(false);
    this.rows.set(id, {
      ...row,
      status: decision.status,
      dueAt: null,
      rejectReason: decision.status === 'REJECTED' ? decision.reason : null,
      ...('orderId' in decision
        ? { qualifyingOrderId: decision.orderId, qualifyingSellerOrderId: decision.sellerOrderId }
        : {}),
      ...(decision.status === 'HELD'
        ? { heldAt: at, holdReasons: decision.reasons }
        : { decidedAt: at }),
      ...(decision.status === 'QUALIFIED' ? { costMinor: decision.costMinor } : {}),
      ...(decision.status === 'EXPIRED'
        ? { qualifyingOrderId: null, qualifyingSellerOrderId: null }
        : {}),
    });
    return Promise.resolve(true);
  }
  private change(
    id: Id<'Referral'>,
    from: ReferralRecord['status'],
    change: Partial<ReferralRecord>,
  ) {
    const row = this.rows.get(id);
    if (row?.status !== from) return Promise.resolve(false);
    this.rows.set(id, { ...row, ...change });
    return Promise.resolve(true);
  }
  startWaiting(...[, id, order, dueAt]: Parameters<ReferralRepository['startWaiting']>) {
    return this.change(id, 'PENDING', {
      status: 'WAITING',
      dueAt,
      qualifyingOrderId: order.orderId,
      qualifyingSellerOrderId: order.sellerOrderId,
    });
  }
  listDue(_market: MarketContext, now: Temporal.Instant, limit: number) {
    const dueMs = (r: ReferralRecord) => r.dueAt?.epochMilliseconds ?? Infinity;
    return Promise.resolve(
      [...this.rows.values()]
        .filter((r) => r.status === 'WAITING' && dueMs(r) <= now.epochMilliseconds)
        .sort((a, b) => dueMs(a) - dueMs(b) || (a.id < b.id ? -1 : 1))
        .slice(0, limit),
    );
  }
  postpone(_market: MarketContext, id: Id<'Referral'>, until: Temporal.Instant) {
    return this.change(id, 'WAITING', { dueAt: until });
  }
  reopen(_market: MarketContext, id: Id<'Referral'>) {
    return this.change(id, 'WAITING', {
      status: 'PENDING',
      dueAt: null,
      qualifyingOrderId: null,
      qualifyingSellerOrderId: null,
    });
  }
  find(_market: MarketContext, id: Id<'Referral'>) {
    return Promise.resolve(this.rows.get(id) ?? null);
  }
  private changeHeld(id: Id<'Referral'>, change: Partial<ReferralRecord>) {
    return this.change(id, 'HELD', change);
  }
  requestRelease(
    _market: MarketContext,
    id: Id<'Referral'>,
    by: Id<'Account'>,
    seenCheckAt: Temporal.Instant | null,
    at: Temporal.Instant,
  ) {
    const looked = this.rows.get(id)?.lastCheck?.at.epochMilliseconds;
    if (looked !== seenCheckAt?.epochMilliseconds) return Promise.resolve(false);
    return this.changeHeld(id, { releaseRequest: { at, by } });
  }
  recordCheck(
    _market: MarketContext,
    id: Id<'Referral'>,
    findings: readonly ReferralFinding[],
    requestedAt: Temporal.Instant | null,
    at: Temporal.Instant,
  ) {
    const asked = this.rows.get(id)?.releaseRequest?.at.epochMilliseconds;
    if (asked !== requestedAt?.epochMilliseconds) return Promise.resolve(false);
    return this.changeHeld(id, { lastCheck: { at, findings }, releaseRequest: null });
  }
  decideHeld(
    ...[, id, decision, by, at]: Parameters<ReferralRepository['decideHeld']>
  ): Promise<boolean> {
    return this.changeHeld(id, {
      status: decision.status,
      decidedAt: at,
      decidedBy: by,
      ...(decision.status === 'QUALIFIED'
        ? { costMinor: decision.costMinor }
        : { rejectReason: decision.reason }),
    });
  }
  reopenRefused(
    ...[, { id }, reopening, lastCheck]: Parameters<ReferralRepository['reopenRefused']>
  ) {
    const row = this.rows.get(id);
    if (row === undefined || row.reopened !== null || row.qualifyingOrderId === null) {
      return Promise.resolve(false);
    }
    return this.change(id, 'REJECTED', {
      status: 'HELD',
      rejectReason: null,
      decidedAt: null,
      decidedBy: null,
      heldAt: reopening.at,
      holdReasons: [...(row.holdReasons ?? []), 'REOPENED'],
      releaseRequest: null,
      lastCheck,
      reopened: reopening,
    });
  }
  costSince(_market: MarketContext, promotionId: Id<'Promotion'>, from: Temporal.Instant) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (r) =>
            r.promotionId === promotionId &&
            r.status === 'QUALIFIED' &&
            r.decidedAt!.epochMilliseconds >= from.epochMilliseconds,
        )
        .reduce((sum, r) => sum + (r.costMinor ?? 0n), 0n),
    );
  }
  countByReferrer(
    _market: MarketContext,
    referrerAccountId: Id<'Account'>,
    promotionId: Id<'Promotion'>,
    status: ReferralStatus,
    notExpiredAt?: Temporal.Instant,
  ) {
    return Promise.resolve(
      [...this.rows.values()].filter(
        (r) =>
          r.referrerAccountId === referrerAccountId &&
          r.promotionId === promotionId &&
          r.status === status &&
          (notExpiredAt === undefined ||
            r.expiresAt.epochMilliseconds > notExpiredAt.epochMilliseconds),
      ).length,
    );
  }
  countByPromotion(_market: MarketContext, promotionId: Id<'Promotion'>, status: ReferralStatus) {
    return Promise.resolve(
      [...this.rows.values()].filter((r) => r.promotionId === promotionId && r.status === status)
        .length,
    );
  }
  async listOrderedByReferrer(market: MarketContext, referrer: Id<'Account'>, limit: number) {
    const all = await this.listByReferrer(market, referrer, this.rows.size);
    return all.filter((r) => r.qualifyingOrderId !== null).slice(0, limit);
  }
  listByReferrer(_market: MarketContext, referrerAccountId: Id<'Account'>, limit: number) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter((r) => r.referrerAccountId === referrerAccountId)
        .sort((a, b) => b.createdAt.epochMilliseconds - a.createdAt.epochMilliseconds)
        .slice(0, limit),
    );
  }
}

/** The published versions of the referral reward in memory. */
export class MemoryReferralTerms implements ReferralTermsRepository {
  readonly versions: ReferralTermsRecord[] = [];
  latest() {
    return Promise.resolve(this.versions.at(-1) ?? null);
  }
  findMany(_market: MarketContext, ids: readonly Id<'ReferralTerms'>[]) {
    return Promise.resolve(this.versions.filter((one) => ids.includes(one.id)));
  }
  list(_market: MarketContext, before: number | null, limit: number) {
    return Promise.resolve(
      [...this.versions]
        .reverse()
        .filter((one) => before === null || one.version < before)
        .slice(0, limit),
    );
  }
  insert(_market: MarketContext, record: ReferralTermsRecord) {
    if (this.versions.some((one) => one.version === record.version)) {
      return Promise.resolve('duplicate' as const);
    }
    this.versions.push(record);
    return Promise.resolve('inserted' as const);
  }
}

export class MemoryReferralPoints implements ReferralPointsRepository {
  readonly rows: ReferralPointsRecord[] = [];
  insert(_market: MarketContext, record: ReferralPointsRecord) {
    if (this.rows.some((r) => r.referralId === record.referralId && r.side === record.side)) {
      return Promise.resolve('duplicate' as const);
    }
    this.rows.push(record);
    return Promise.resolve('inserted' as const);
  }
  pointsOf(_market: MarketContext, referralId: Id<'Referral'>, side: string) {
    const row = this.rows.find((r) => r.referralId === referralId && r.side === side);
    return Promise.resolve(row?.points ?? null);
  }
  earnedByReferrer(_market: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(
      this.rows
        .filter((r) => r.side === 'referrer' && r.accountId === accountId)
        .reduce((sum, r) => sum + r.points, 0),
    );
  }
}

/** The points program, closed until a test opens it. */
export class FakeInvitePoints implements InvitePoints {
  answer: InvitePointsNow = { known: true, open: false, name: null, price: null };
  now() {
    return Promise.resolve(this.answer);
  }
}

/** The list of referrals over the rows in memory. */
export class MemoryReferralList implements ReferralListReader {
  constructor(private readonly referrals: () => MemoryReferrals) {}
  private matching(filter: ReferralListFilter, now: Temporal.Instant): ReferralRecord[] {
    const { search, ids, customerAccountId: customer } = filter;
    const hasPerson = (r: ReferralRecord, id: string) =>
      r.referrerAccountId === id || r.refereeAccountId === id;
    return [...this.referrals().rows.values()].filter((r) => {
      const over = r.expiresAt.epochMilliseconds <= now.epochMilliseconds;
      const status = r.status === 'PENDING' && over ? 'EXPIRED' : r.status;
      return (
        (filter.status === null || filter.status === status) &&
        (ids === null || ids.includes(r.id)) &&
        (search === null ||
          [r.id, r.qualifyingOrderId].includes(search.id as never) ||
          (search.accounts && hasPerson(r, search.id))) &&
        (filter.holdReasons.length === 0 ||
          filter.holdReasons.some((one) => r.holdReasons?.includes(one))) &&
        (filter.rejectReasons.length === 0 ||
          (r.rejectReason !== null && filter.rejectReasons.includes(r.rejectReason))) &&
        (customer === null || hasPerson(r, customer))
      );
    });
  }
  list(
    _market: MarketContext,
    filter: ReferralListFilter,
    window: ReferralListWindow,
    now: Temporal.Instant,
  ) {
    const sign = window.descending ? -1 : 1;
    const held = (r: ReferralRecord) => r.heldAt?.epochMilliseconds ?? null;
    const byId = (a: ReferralRecord, b: ReferralRecord) => (a.id < b.id ? -sign : sign);
    const byHeld = (a: ReferralRecord, b: ReferralRecord) => {
      const [x, y] = [held(a), held(b)];
      if (x === y) return byId(a, b);
      return x === null ? 1 : y === null ? -1 : (x - y) * sign;
    };
    return Promise.resolve(
      this.matching(filter, now)
        .sort(window.sort === 'HELD' ? byHeld : byId)
        .slice(window.offset, window.offset + window.limit),
    );
  }
  count(_market: MarketContext, filter: ReferralListFilter, now: Temporal.Instant) {
    return Promise.resolve(this.matching(filter, now).length);
  }
}

/** The phase 3 dependencies, fresh: spread into a deps object. */
/** An audit reader with no rows and an identity that names nobody: the default of a spec that does not read the activity. */
const NO_ACTIVITY = {
  auditTrail: {
    history: () => Promise.resolve(ok([])),
    historyOf: () => Promise.resolve(ok([])),
  },
  actors: { labelsOf: () => Promise.resolve(new Map()) },
};

export function phase3Fakes() {
  const coupons = new MemoryCoupons();
  const orderFacts = new FakeOrderFacts();
  const payoutAnchors = new FakePayoutAnchors();
  payoutAnchors.sellerOf = (sellerOrderId) => orderFacts.orders.get(sellerOrderId)?.sellerId;
  return {
    ...NO_ACTIVITY,
    coupons,
    customerAccounts: new FakeCustomerAccounts(),
    settledAdmins: new FakeSettledAdmins(),
    savedCodes: new MemorySavedCodes(),
    codeTries: new FakeCodeTries(),
    apologies: new MemoryApologies(() => coupons),
    apologyOrders: new FakeApologyOrders(),
    gifts: new MemoryGiftCoupons(() => coupons),
    promotionApprovals: new MemoryPromotionApprovals(),
    goodsGroups: new FakeGoodsGroups(),
    nameClaims: new FakeNameClaimCheck(),
    orderHistory: new FakeCustomerOrderHistory(),
    storeFollows: new FakeStoreFollows(),
    groupMembership: new FakeGroupMembership(),
    exclusiveCustomers: new FakeExclusiveCustomers(),
    orderFacts,
    payoutAnchors,
    accountSources: new MemoryAccountSources(),
    referralSignals: new FakeReferralSignals(),
    walletCredit: new FakeWalletCredit(),
    sellerCashbackLedger: new FakeSellerCashbackLedger(),
    credits: new MemoryCredits(),
    referrals: new MemoryReferrals(),
    referralTerms: new MemoryReferralTerms(),
    referralPoints: new MemoryReferralPoints(),
    invitePoints: new FakeInvitePoints(),
    redemptions: new MemoryRedemptions(),
    outbox: new RecordingModuleOutbox(PROMOTIONS_EVENTS),
  };
}
