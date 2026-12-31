import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  FundingCheck,
  FundingCheckUpdate,
  PayoutFundingRepository,
} from '../../src/modules/commission-payouts/application/ports/payout-funding.repository';
import type { LedgerRepository } from '../../src/modules/commission-payouts/application/ports/ledger.repository';
import type {
  AbandonAnswer,
  InstructAnswer,
  PaymentsPayouts,
  PayoutPolicy,
  PayoutPrerequisites,
  PrerequisiteAnswer,
  PermitAnswer,
  PlatformBalance,
  SellerPayoutAccess,
  SellerZone,
  StoredTransfer,
  TransferLookup,
} from '../../src/modules/commission-payouts/application/ports/payout-gateways';
import type {
  LateTransfer,
  PayoutPage,
  PayoutRepository,
  PayoutStep,
  PayoutWithItems,
  SellerPayoutPosition,
  VoidedPart,
} from '../../src/modules/commission-payouts/application/ports/payout.repository';
import {
  canTransition,
  COUNTED_STATES,
  FREEING_STATES,
  isAboveLimit,
  LIVE_STATES,
  type AboveLimitReason,
  type Payout,
  type PayoutItem,
  type PayoutSplit,
  type PayoutState,
} from '../../src/modules/commission-payouts/domain/payout';

// In-memory stand-ins for the package 6d stores and gateways. Like the real tables they are keyed
// by Market, refuse a second live payout per seller and a transition the state machine does not
// have (the database does both), and `change` is a compare-and-set on state and version.

const key = (market: MarketContext, id: string) => `${market.marketId}:${id}`;
const inMarket = (market: MarketContext, k: string) => k.startsWith(`${market.marketId}:`);

export class MemoryPayouts implements PayoutRepository {
  readonly rows = new Map<string, Payout>();
  readonly itemRows = new Map<string, readonly PayoutItem[]>();
  readonly history = new Map<string, readonly PayoutStep[]>();
  /** The late transfers of the journal, by payout. */
  readonly lateRows = new Map<string, LateTransfer>();
  /** Counts `change` calls that lost the compare-and-set. */
  lostChanges = 0;

  insert(market: MarketContext, payout: Payout, items: readonly PayoutItem[]) {
    if (
      LIVE_STATES.includes(payout.state) &&
      [...this.rows.entries()].some(
        ([k, row]) =>
          inMarket(market, k) &&
          row.sellerId === payout.sellerId &&
          LIVE_STATES.includes(row.state),
      )
    ) {
      throw new Error('payouts: one live payout per seller');
    }
    if (items.reduce((sum, item) => sum + item.amount, 0n) !== payout.gross) {
      throw new Error('payouts: the items must add up to the gross');
    }
    this.rows.set(key(market, payout.id), payout);
    this.itemRows.set(key(market, payout.id), items);
    this.record(market, null, payout);
    return Promise.resolve();
  }
  find(market: MarketContext, id: Id<'Payout'>) {
    return Promise.resolve(this.rows.get(key(market, id)) ?? null);
  }
  findWithItems(market: MarketContext, id: Id<'Payout'>): Promise<PayoutWithItems | null> {
    const payout = this.rows.get(key(market, id));
    if (payout === undefined) return Promise.resolve(null);
    return Promise.resolve({ payout, items: this.itemRows.get(key(market, id)) ?? [] });
  }
  countItems(market: MarketContext, id: Id<'Payout'>) {
    return Promise.resolve(this.itemRows.get(key(market, id))?.length ?? 0);
  }
  /** The payouts with a tax invoice for their commission. */
  readonly invoiced = new Set<string>();
  hasCommissionInvoice(_market: MarketContext, id: Id<'Payout'>) {
    return Promise.resolve(this.invoiced.has(id));
  }
  findByTransferExecution(market: MarketContext, transferExecutionId: string) {
    return Promise.resolve(
      [...this.rows.entries()].find(
        ([k, row]) => inMarket(market, k) && row.transferExecutionId === transferExecutionId,
      )?.[1] ?? null,
    );
  }
  private of(market: MarketContext, sellerId: Id<'Seller'>): Payout[] {
    return [...this.rows.entries()]
      .filter(([k, row]) => inMarket(market, k) && row.sellerId === sellerId)
      .map(([, row]) => row);
  }
  findLive(market: MarketContext, sellerId: Id<'Seller'>) {
    const rows = this.of(market, sellerId);
    const queued = rows
      .filter((row) => row.state === 'queued')
      .sort((a, b) => a.split!.partNo - b.split!.partNo);
    return Promise.resolve(
      rows.find((row) => LIVE_STATES.includes(row.state)) ?? queued[0] ?? null,
    );
  }
  findSplit(market: MarketContext, splitId: PayoutSplit['id']) {
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(([k, row]) => inMarket(market, k) && row.split?.id === splitId)
        .sort(([, a], [, b]) => a.split!.partNo - b.split!.partNo)
        .map(([k, payout]) => ({ payout, items: this.itemRows.get(k) ?? [] })),
    );
  }
  hasStoppedSplit(market: MarketContext, sellerId: Id<'Seller'>) {
    const rows = this.of(market, sellerId);
    const createdAt = (row: Payout) => row.createdAt.epochMilliseconds;
    const latest = rows
      .filter((row) => row.split !== null)
      .sort((a, b) => createdAt(b) - createdAt(a))[0];
    if (latest === undefined) return Promise.resolve(false);
    const parts = rows.filter((row) => row.split?.id === latest.split!.id);
    return Promise.resolve(
      parts.some((row) => FREEING_STATES.includes(row.state)) &&
        !rows.some(
          (row) =>
            row.state === 'paid' && row.approval !== null && createdAt(row) > createdAt(latest),
        ),
    );
  }
  listVoidedParts(
    market: MarketContext,
    since: Temporal.Instant,
    after: VoidedPart | null,
    limit: number,
  ) {
    const at = (row: { voidedAt: Temporal.Instant }) => row.voidedAt.epochMilliseconds;
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(([k, row]) => inMarket(market, k) && row.state === 'voided' && row.split !== null)
        .map(([, row]) => ({
          payoutId: row.id,
          voidedAt: row.stateChangedAt,
          aboveLimit: isAboveLimit(row),
        }))
        .filter((part) => at(part) >= since.epochMilliseconds)
        .sort((a, b) => at(a) - at(b) || (a.payoutId < b.payoutId ? -1 : 1))
        .filter(
          (part) =>
            after === null ||
            at(part) > at(after) ||
            (at(part) === at(after) && part.payoutId > after.payoutId),
        )
        .slice(0, limit),
    );
  }
  change(market: MarketContext, before: Payout, after: Payout) {
    const stored = this.rows.get(key(market, before.id));
    if (
      stored === undefined ||
      stored.state !== before.state ||
      stored.version !== before.version
    ) {
      this.lostChanges += 1;
      return Promise.resolve(false);
    }
    if (after.state !== before.state && !canTransition(before.state, after.state)) {
      throw new Error(`payouts: ${before.state} -> ${after.state} is refused by the guard trigger`);
    }
    this.rows.set(key(market, before.id), after);
    if (after.state !== before.state) this.record(market, before, after);
    return Promise.resolve(true);
  }
  position(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerPayoutPosition> {
    const itemAmounts = new Map<Id<'SellerOrder'>, bigint>();
    const takenAmounts = new Map<Id<'SellerOrder'>, bigint>();
    let nettedTotal = 0n;
    let givenBack = 0n;
    let hasPaid = false;
    for (const [k, payout] of this.rows.entries()) {
      if (!inMarket(market, k) || payout.sellerId !== sellerId) continue;
      if (payout.state === 'paid') hasPaid = true;
      const counted = COUNTED_STATES.includes(payout.state);
      if (counted) nettedTotal += payout.netted;
      if (counted && payout.netted < 0n) givenBack -= payout.netted;
      if (FREEING_STATES.includes(payout.state)) continue;
      for (const item of this.itemRows.get(k) ?? []) {
        itemAmounts.set(item.sellerOrderId, item.amount);
        if (counted) takenAmounts.set(item.sellerOrderId, item.amount);
      }
    }
    const lateTransfers = new Map<string, bigint>();
    for (const [k, late] of this.lateRows.entries()) {
      const payout = this.rows.get(k)!;
      if (!inMarket(market, k) || payout.sellerId !== sellerId) continue;
      const owed = lateTransfers.get(payout.currency) ?? 0n;
      lateTransfers.set(payout.currency, owed + late.amount - late.returned);
    }
    return Promise.resolve({
      ...{ itemAmounts, takenAmounts, nettedTotal, givenBack, lateTransfers, hasPaid },
    });
  }
  findLateTransfer(market: MarketContext, payoutId: Id<'Payout'>) {
    return Promise.resolve(this.lateRows.get(key(market, payoutId)) ?? null);
  }
  lateTransfersOf(market: MarketContext, payoutIds: readonly Id<'Payout'>[]) {
    return Promise.resolve(
      new Map(
        payoutIds.flatMap((id): [Id<'Payout'>, LateTransfer][] => {
          const late = this.lateRows.get(key(market, id));
          return late === undefined ? [] : [[id, late]];
        }),
      ),
    );
  }
  countedSince(market: MarketContext, sellerId: Id<'Seller'>, after: Temporal.Instant) {
    return Promise.resolve(
      [...this.rows.entries()].flatMap(([k, row]) =>
        inMarket(market, k) &&
        row.sellerId === sellerId &&
        COUNTED_STATES.includes(row.state) &&
        row.createdAt.epochMilliseconds > after.epochMilliseconds
          ? [{ netted: row.netted, transfer: row.transfer }]
          : [],
      ),
    );
  }
  findMany(market: MarketContext, ids: readonly Id<'Payout'>[]) {
    return Promise.resolve(
      ids.flatMap((id) => {
        const row = this.rows.get(key(market, id));
        return row === undefined ? [] : [row];
      }),
    );
  }
  /** As if the money of a payout moved whenever its state last changed. */
  idsPostedIn(market: MarketContext, from: Temporal.Instant, to: Temporal.Instant) {
    return Promise.resolve(
      this.idsOf(
        market,
        (row) =>
          (row.state === 'instructed' || row.state === 'paid' || row.state === 'failed') &&
          Temporal.Instant.compare(row.stateChangedAt, from) >= 0 &&
          Temporal.Instant.compare(row.stateChangedAt, to) < 0,
      ),
    );
  }
  idsNotSentSince(market: MarketContext, since: Temporal.Instant) {
    return Promise.resolve(
      this.idsOf(
        market,
        (row) =>
          row.state === 'not-sent' && Temporal.Instant.compare(row.stateChangedAt, since) >= 0,
      ),
    );
  }
  private idsOf(market: MarketContext, matches: (row: Payout) => boolean) {
    return [...this.rows.entries()]
      .filter(([k, row]) => inMarket(market, k) && matches(row))
      .map(([, row]) => row.id);
  }
  postLateTransfer(
    market: MarketContext,
    payout: Payout,
    transferExecutionId: string,
    at: Temporal.Instant,
  ) {
    const k = key(market, payout.id);
    if (this.rows.get(k)?.state !== 'not-sent' || this.lateRows.has(k)) {
      throw new Error('payout_postings: not a late transfer of a payout that was not sent');
    }
    this.lateRows.set(k, {
      transferExecutionId,
      amount: payout.transfer,
      returned: 0n,
      returns: 0,
      postedAt: at,
    });
    return Promise.resolve();
  }
  postLateReturn(market: MarketContext, payout: Payout, late: LateTransfer, amount: bigint) {
    const k = key(market, payout.id);
    const stored = this.lateRows.get(k);
    if (
      stored === undefined ||
      stored.transferExecutionId !== late.transferExecutionId ||
      stored.returns !== late.returns ||
      amount <= 0n ||
      stored.returned + amount > stored.amount
    ) {
      throw new Error('payout_postings: not a return of this late transfer');
    }
    this.lateRows.set(k, {
      ...stored,
      returned: stored.returned + amount,
      returns: stored.returns + 1,
    });
    return Promise.resolve();
  }
  listByState(market: MarketContext, states: readonly PayoutState[], limit: number) {
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(([k, row]) => inMarket(market, k) && states.includes(row.state))
        .map(([, row]) => row)
        .sort(
          (a, b) =>
            a.stateChangedAt.epochMilliseconds - b.stateChangedAt.epochMilliseconds ||
            a.id.localeCompare(b.id),
        )
        .slice(0, limit),
    );
  }
  listApprovedBySlot(market: MarketContext, limit: number) {
    const at = (instant: Temporal.Instant) => instant.epochMilliseconds;
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(([k, row]) => inMarket(market, k) && row.state === 'approved')
        .map(([, row]) => row)
        .sort(
          (a, b) =>
            at(a.slotAt) - at(b.slotAt) ||
            at(a.createdAt) - at(b.createdAt) ||
            a.id.localeCompare(b.id),
        )
        .slice(0, limit),
    );
  }
  findNewest(market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(
      this.newestFirst(this.of(market, sellerId), { limit: 1, after: null })[0] ?? null,
    );
  }
  listFenced(market: MarketContext, sellerId: Id<'Seller'>, limit: number) {
    const fenced = this.of(market, sellerId).filter((row) => row.outcomeCode === 'payout-unwound');
    return Promise.resolve(
      this.newestFirst(fenced, { limit, after: null }).map((row) => ({
        id: row.id,
        slotAt: row.slotAt,
        endedAt: row.stateChangedAt,
        postedAt: this.lateRows.get(key(market, row.id))?.postedAt ?? null,
      })),
    );
  }
  listHistory(market: MarketContext, payoutId: Id<'Payout'>) {
    return Promise.resolve(this.history.get(key(market, payoutId)) ?? []);
  }
  /** What the triggers of the table do. */
  private record(market: MarketContext, before: Payout | null, after: Payout) {
    const approved = before?.state === 'awaiting-approval' && after.state === 'approved';
    const k = key(market, after.id);
    this.history.set(k, [
      ...(this.history.get(k) ?? []),
      {
        state: after.state,
        at: after.stateChangedAt,
        admin: approved ? after.approval!.approvedBy : null,
        code: FREEING_STATES.includes(after.state) ? after.outcomeCode : null,
      },
    ]);
  }
  sumInstructing(market: MarketContext, currency: string) {
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(
          ([k, row]) =>
            inMarket(market, k) && row.state === 'instructing' && row.currency === currency,
        )
        .reduce((sum, [, row]) => sum + row.transfer, 0n),
    );
  }
  list(market: MarketContext, filter: { readonly state: PayoutState | null }, page: PayoutPage) {
    return Promise.resolve(
      this.newestFirst(
        [...this.rows.entries()]
          .filter(([k, row]) => inMarket(market, k) && (filter.state ?? row.state) === row.state)
          .map(([, row]) => row),
        page,
      ),
    );
  }
  listForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    hidden: readonly PayoutState[],
    page: PayoutPage,
  ) {
    return Promise.resolve(
      this.newestFirst(
        [...this.rows.entries()]
          .filter(
            ([k, row]) =>
              inMarket(market, k) && row.sellerId === sellerId && !hidden.includes(row.state),
          )
          .map(([, row]) => row),
        page,
      ),
    );
  }
  sumTransferredSince(market: MarketContext, since: Temporal.Instant) {
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(
          ([k, row]) =>
            inMarket(market, k) &&
            (row.state === 'instructed' || row.state === 'paid') &&
            row.instructingAt !== null &&
            row.instructingAt.epochMilliseconds >= since.epochMilliseconds,
        )
        .reduce((sum, [, row]) => sum + row.transfer, 0n),
    );
  }

  private newestFirst(rows: Payout[], page: PayoutPage): Payout[] {
    return rows
      .filter(
        (row) =>
          page.after === null ||
          row.createdAt.epochMilliseconds < page.after.createdAt.epochMilliseconds ||
          (row.createdAt.epochMilliseconds === page.after.createdAt.epochMilliseconds &&
            row.id < page.after.id),
      )
      .sort(
        (a, b) =>
          b.createdAt.epochMilliseconds - a.createdAt.epochMilliseconds || b.id.localeCompare(a.id),
      )
      .slice(0, page.limit);
  }
}

/** What each seller order is worth, set by the test; the only ledger method the run reads. */
export class NetLedger {
  readonly nets = new Map<string, { sellerId: Id<'Seller'>; net: bigint }>();
  set(sellerId: Id<'Seller'>, sellerOrderId: Id<'SellerOrder'>, net: bigint) {
    this.nets.set(sellerOrderId, { sellerId, net });
  }
  asRepository(): LedgerRepository {
    return {
      netBySellerOrder: (_m: MarketContext, sellerId: Id<'Seller'>) =>
        Promise.resolve(
          [...this.nets.entries()]
            .filter(([, row]) => row.sellerId === sellerId)
            .map(([sellerOrderId, row]) => ({
              sellerOrderId: sellerOrderId as Id<'SellerOrder'>,
              net: row.net,
            }))
            .sort((a, b) => a.sellerOrderId.localeCompare(b.sellerOrderId)),
        ),
    } as unknown as LedgerRepository;
  }
}

export class ScriptedAccess implements SellerPayoutAccess {
  readonly zonesBySeller = new Map<string, SellerZone>();
  readonly eligibleSellers = new Set<string>();
  unavailable = false;
  eligibleCalls = 0;
  /** Runs at the start of each `eligible` call with its number: a test moves the world meanwhile. */
  onEligible: ((call: number) => void) | null = null;
  zones(_context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    if (this.unavailable) return Promise.resolve('unavailable' as const);
    const out = new Map<Id<'Seller'>, SellerZone>();
    for (const id of sellerIds) {
      const zone = this.zonesBySeller.get(id);
      if (zone !== undefined) out.set(id, zone);
    }
    return Promise.resolve(out);
  }
  eligible(_context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    this.eligibleCalls += 1;
    this.onEligible?.(this.eligibleCalls);
    if (this.unavailable) return Promise.resolve('unavailable' as const);
    return Promise.resolve(new Map(sellerIds.map((id) => [id, this.eligibleSellers.has(id)])));
  }
}

export class ScriptedPrerequisites implements PayoutPrerequisites {
  answer: PrerequisiteAnswer = 'ok';
  check() {
    return Promise.resolve(this.answer);
  }
  notOpen() {
    return this.answer === 'not-open';
  }
}

export interface InstructCall {
  readonly instructionKey: string;
  readonly sellerId: Id<'Seller'>;
  readonly amountMinor: bigint;
  readonly currency: string;
}

export interface PermitCall extends InstructCall {
  readonly reason: AboveLimitReason;
  readonly proofSubject: string;
}

/** The currency of each test Market. */
export const MARKET_CURRENCIES: Readonly<Record<string, string>> = { AU: 'AUD', ZZ: 'JPY' };

/** payments as the payout code sees it: ready accounts, a scripted answer to each call, a log. */
export class ScriptedPayments implements PaymentsPayouts {
  constructor(
    private readonly currencyOf: (market: MarketContext) => string = (market) =>
      MARKET_CURRENCIES[market.marketId]!,
    private readonly now: () => Temporal.Instant = () => Temporal.Instant.fromEpochMilliseconds(0),
  ) {}
  readonly ready = new Set<string>();
  readonly instructed: InstructCall[] = [];
  readonly abandoned: string[] = [];
  readonly permitted: PermitCall[] = [];
  permitAnswer: PermitAnswer | 'unavailable' = { kind: 'granted' };
  /** Runs in each permit call: a test moves the world between the permit and the approval. */
  onPermit: (() => void) | null = null;
  /** When each seller's payout account last changed. */
  readonly accountChanges = new Map<string, Temporal.Instant>();
  accountChangeUnavailable = false;
  /** The stored transfer of a key; nothing was taken back of it unless the test says so. */
  readonly transfers = new Map<
    string,
    Omit<TransferLookup, 'reversedMinor'> & { readonly reversedMinor?: bigint }
  >();
  /** The stored transfers by their own id, for the ones no payout holds. */
  readonly stored = new Map<string, StoredTransfer>();
  unavailable = false;
  instructAnswer: InstructAnswer | 'unavailable' = { kind: 'accepted', transferExecutionId: '' };
  abandonAnswer: AbandonAnswer | 'unavailable' = { kind: 'abandoned' };
  lookupUnavailable = false;

  readiness(_context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    if (this.unavailable) return Promise.resolve('unavailable' as const);
    return Promise.resolve(new Map(sellerIds.map((id) => [id, this.ready.has(id)])));
  }
  instruct(
    _context: CallContext,
    request: InstructCall & { readonly reference: string },
  ): Promise<InstructAnswer | 'unavailable'> {
    this.instructed.push({
      instructionKey: request.instructionKey,
      sellerId: request.sellerId,
      amountMinor: request.amountMinor,
      currency: request.currency,
    });
    return Promise.resolve(this.instructAnswer);
  }
  /** What the platform has at Stripe: enough for everything unless a test says otherwise. */
  balance: { readonly availableMinor: bigint; readonly pendingMinor: bigint } | 'unavailable' = {
    availableMinor: 1_000_000_000n,
    pendingMinor: 0n,
  };
  balanceReads = 0;
  platformBalance({ market }: CallContext): Promise<PlatformBalance | 'unavailable'> {
    this.balanceReads += 1;
    if (this.balance === 'unavailable') return Promise.resolve('unavailable' as const);
    const readAt = this.now();
    return Promise.resolve({ ...this.balance, currency: this.currencyOf(market), readAt });
  }
  permitAboveLimit(_context: CallContext, request: PermitCall) {
    this.permitted.push({ ...request });
    this.onPermit?.();
    return Promise.resolve(this.permitAnswer);
  }
  accountChangedSince(_context: CallContext, sellerId: Id<'Seller'>, since: Temporal.Instant) {
    if (this.accountChangeUnavailable) return Promise.resolve('unavailable' as const);
    const at = this.accountChanges.get(sellerId);
    return Promise.resolve(at !== undefined && Temporal.Instant.compare(at, since) > 0);
  }
  lastAccountChange(_context: CallContext, sellerId: Id<'Seller'>) {
    if (this.accountChangeUnavailable) return Promise.resolve('unavailable' as const);
    return Promise.resolve(this.accountChanges.get(sellerId) ?? null);
  }
  lookup(_context: CallContext, instructionKeys: readonly string[]) {
    if (this.lookupUnavailable) return Promise.resolve('unavailable' as const);
    return Promise.resolve(
      instructionKeys.map((instructionKey): TransferLookup => ({
        state: 'none',
        transferExecutionId: null,
        amountMinor: null,
        currency: null,
        reversedMinor: 0n,
        ...this.transfers.get(instructionKey),
        instructionKey,
      })),
    );
  }
  transferOf(_context: CallContext, transferExecutionId: string) {
    if (this.lookupUnavailable) return Promise.resolve('unavailable' as const);
    return Promise.resolve(this.stored.get(transferExecutionId) ?? null);
  }
  abandon(_context: CallContext, instructionKey: string) {
    this.abandoned.push(instructionKey);
    return Promise.resolve(this.abandonAnswer);
  }
}

/** The funding checks, keyed like the table by Market and currency. */
export class MemoryPayoutFunding implements PayoutFundingRepository {
  readonly rows = new Map<string, FundingCheck>();
  find(market: MarketContext, currency: string) {
    return Promise.resolve(this.rows.get(key(market, currency)) ?? null);
  }
  save(market: MarketContext, { refusedAt, ...check }: FundingCheckUpdate) {
    const stored = this.rows.get(key(market, check.currency));
    this.rows.set(key(market, check.currency), {
      ...check,
      refusedAt: refusedAt ?? stored?.refusedAt ?? null,
    });
    return Promise.resolve();
  }
  noteRefusal(market: MarketContext, currency: string, at: Temporal.Instant) {
    const stored = this.rows.get(key(market, currency));
    if (stored !== undefined) this.rows.set(key(market, currency), { ...stored, refusedAt: at });
    return Promise.resolve();
  }
}

export class FixedPayoutPolicy implements PayoutPolicy {
  constructor(
    private readonly zones: Readonly<Record<string, string>>,
    private readonly currencies: Readonly<Record<string, string>>,
    /** Null: the Market's payments config cannot be read. */
    public maxTransferMinor: bigint | null = 500_000n,
    readonly dailyAlertMinor = 2_000_000n,
    readonly sendLeaseSeconds = 60,
  ) {}
  limits(market: MarketContext) {
    if (this.maxTransferMinor === null) return null;
    return {
      maxTransferMinor: this.maxTransferMinor,
      dailyAlertMinor: this.dailyAlertMinor,
      currency: this.currencies[market.marketId]!,
      sendLeaseSeconds: this.sendLeaseSeconds,
    };
  }
  marketTimeZone(market: MarketContext) {
    return this.zones[market.marketId]!;
  }
}
