import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  MarketContext,
  Result,
} from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { TransactionConflictError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_RESERVE_LINES,
  type AccessUnavailable,
  type RequestThrottled,
  type ReserveFailure,
  type ReserveRequest,
  type ReserveResult,
} from '../../contracts/ordering-port';
import {
  AllocationPolicy,
  type AllocationRequest,
  type LineFailure,
} from '../../domain/allocation-policy';
import { CoolDownPolicy } from '../../domain/cool-down-policy';
import { CustomerCapPolicy } from '../../domain/customer-cap-policy';
import { isLargeShare, isRepeatRelease, REPEAT_RELEASE_HOURS } from '../../domain/hoarding-alerts';
import { UnpaidHoldCapPolicy } from '../../domain/unpaid-hold-cap-policy';
import { Reservation } from '../../domain/reservation';
import { SellableCalculator } from '../../domain/sellable-calculator';
import { availabilityOf, MAX_STOCK_LEVEL, type Availability } from '../../domain/stock';
import type { AvailabilitySignalRepository } from '../ports/availability-signal.repository';
import { ORIGIN_RESERVE_LIMITS, RESERVE_LIMITS, rateVerdict } from '../../domain/rate-limits';
import type { InventoryPolicyProvider } from '../ports/inventory-policy-provider';
import type { RateCounterKeys } from '../ports/rate-counter-keys';
import type { RateCounterRepository } from '../ports/rate-counter.repository';
import type { ReservationRepository } from '../ports/reservation.repository';
import type { SellerInventoryRepository } from '../ports/seller-inventory.repository';
import {
  distinctSellUnits,
  insufficientOf,
  lockSellUnitsOf,
  recomputeSellUnitSignals,
  sellerPriorities,
} from '../reservation-support';
import { validationFailed } from '../source-use-case-support';

export interface ReserveDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reservations: ReservationRepository;
  readonly inventories: SellerInventoryRepository;
  readonly policies: InventoryPolicyProvider;
  readonly signals: AvailabilitySignalRepository;
  readonly outbox: OutboxWriter;
  readonly counters: RateCounterRepository;
  readonly counterKeys: RateCounterKeys;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/** The longest a statement of the reserve unit may wait for a stock lock (design 4.2 step 2). */
const LOCK_TIMEOUT_MS = 3000;

const CONFLICT_RETRY = Object.freeze({ code: 'conflict.retry' as const });
const UNAVAILABLE = Object.freeze({ code: 'access.unavailable' as const });

interface CheckedLine {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly quantity: number;
}

/**
 * `inventory.reserve` (inventory design 3.1, 4.2, 5.1; data design 4.4): the 15-minute hold of a
 * whole checkout, all lines or none (INV-07).
 *
 * Rule `own-resources`, customer population only: the holder is the actor's account, never an
 * input. The acting-as refusal (Hassan finding 8) cannot be written until SEL-08 gives the actor
 * an acting-as marker; `reserve.acting-as.spec.ts` is the tripwire that fails the build when it
 * does.
 *
 * Before the work, the client origin's budget (30 per 15 minutes per Market) and then the holder's
 * (6 calls per 15 minutes, 30 per 24 hours; design 5.4, M2) are spent, each in a unit of its own,
 * so a refused call keeps its count and a call the origin refuses costs the account nothing; a replay of the live reservation is not counted. A request
 * without a client origin fails closed. Over the budget the answer is `request.throttled`; a limiter that
 * cannot answer fails closed with `access.unavailable` (Hassan finding 6).
 *
 * One READ COMMITTED unit with `lockTimeoutMs: 3000` (a timeout, a deadlock or a same-holder race
 * answers `conflict.retry`). Inside, in order: the holder's ACTIVE reservation (a replay with the
 * same checkout and lines returns it, nothing else happens); the holder's ended holds of the
 * requested sell units (the 5B cool-down); one `FOR NO KEY UPDATE` statement over
 * every non-retired item of every requested sell unit and of the previous reservation's, in
 * ascending id order; the previous reservation released as `superseded`; the held sums (a new
 * statement); per line the cap (before allocation, finding 1), the cool-down (gap 5, option 5B:
 * reason `cooling-down`), for a low sell unit the cross-account cap on unpaid holds (option 5A:
 * reason `held`) and the allocation; the new
 * reservation; the signals. An `err` commits nothing, so the release is undone with it.
 */
export class Reserve extends UseCase<ReserveRequest, ReserveResult, ReserveFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'inventory.reserve',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('Reserve');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReserveDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReserveRequest,
  ): Promise<Result<ReserveResult, ReserveFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'customer') {
      return err({ code: 'access.denied' });
    }
    const checked = this.check(input);
    if (!checked.ok) return checked;
    const budget = await this.spendBudget(
      context,
      actor.accountId,
      checked.value,
      input.clientOrigin,
    );
    if (budget.refused !== null) return err(budget.refused);

    let result: Result<Placed, ReserveFailure>;
    try {
      result = await this.deps.unitOfWork.run(
        market,
        () => this.place(context, market, actor.accountId, checked.value, budget.uncounted),
        { lockTimeoutMs: LOCK_TIMEOUT_MS },
      );
    } catch (error) {
      if (error instanceof TransactionConflictError) {
        this.#logger.warn({
          msg: 'inventory.reserve.conflict-retry',
          metric: 'conflict.retry',
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
        return err(CONFLICT_RETRY);
      }
      throw error;
    }
    if (!result.ok) {
      this.#logger.log({
        msg: 'inventory.reserve.refused',
        code: result.error.code,
        ...(result.error.code === 'inventory.insufficient'
          ? { lines: result.error.details.lines.map((line) => line.reason) }
          : {}),
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return result;
    }
    this.#logger.log({
      msg: 'inventory.reserve.done',
      reservationId: result.value.reservationId,
      lines: result.value.lines.length,
      replayed: result.value.replayed,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    // After the commit and outside its transaction: an alert read that fails can never abort the
    // reservation (design 5.4: alerts only log).
    if (result.value.hoarding !== undefined) {
      await this.warnOfHoarding(context, result.value.reservationId, result.value.hoarding);
    }
    return ok({
      reservationId: result.value.reservationId,
      expiresAt: result.value.expiresAt,
      lines: result.value.lines,
    });
  }

  /** Spends one call from the holder's budget; `null` when allowed or when it is a live replay. */
  private async spendBudget(
    context: CallContext,
    holder: Id<'Account'>,
    input: { checkoutRef: string; lines: CheckedLine[] },
    clientOrigin: unknown,
  ): Promise<{ refused: RequestThrottled | AccessUnavailable | null; uncounted: boolean }> {
    const { market } = context;
    // No usable origin: the per-origin limit cannot be evaluated, so nothing is held (fail closed,
    // Hassan finding 6). Checked before the replay peek, so no call skips the origin.
    if (typeof clientOrigin !== 'string' || clientOrigin.length === 0) {
      this.#logger.warn({
        msg: 'inventory.reserve.origin-missing',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return { refused: UNAVAILABLE, uncounted: false };
    }
    const { unitOfWork, reservations, counters, counterKeys, clock } = this.deps;
    try {
      const now = clock.now();
      // A replay (same checkout, same lines, still live) is not counted (design 5.4). If the peek
      // fails the call is counted, never waved through.
      const replayed = await unitOfWork
        .run(
          market,
          async () => {
            const previous = await reservations.findActiveByHolder(market, holder);
            return ok(
              previous !== null &&
                previous.isLiveAt(now) &&
                previous.matches(input.checkoutRef, input.lines),
            );
          },
          { readOnly: true },
        )
        .then((peek) => peek.ok && peek.value)
        .catch(() => false);
      if (replayed) return { refused: null, uncounted: true };
      // The origin first, in a unit of its own: a call it refuses is not counted on the account,
      // so callers sharing an address (CGNAT, an office) cannot spend a buyer's own budget
      // (Hassan on #1521). Then the account's counters in a second unit. Each unit takes its rows
      // in the repository's fixed order, and every call takes origin before account, so no two
      // units wait on each other in a cycle. The origin is hashed with its kind and Market.
      const origin = await unitOfWork.run(market, async () =>
        ok(
          await counters.reserve(
            market,
            ORIGIN_RESERVE_LIMITS.map((limit) => ({
              limit,
              keyHash: counterKeys.keyOf(market, limit.kind, clientOrigin),
            })),
            now,
          ),
        ),
      );
      if (!origin.ok) return { refused: UNAVAILABLE, uncounted: false };
      const originVerdict = rateVerdict(ORIGIN_RESERVE_LIMITS, origin.value, now);
      if (!originVerdict.allowed) {
        return this.throttled(context, 'origin', originVerdict.retryAfterSeconds);
      }
      const account = await unitOfWork.run(market, async () =>
        ok(
          await counters.reserve(
            market,
            RESERVE_LIMITS.map((limit) => ({
              limit,
              keyHash: counterKeys.keyOf(market, limit.kind, holder),
            })),
            now,
          ),
        ),
      );
      if (!account.ok) return { refused: UNAVAILABLE, uncounted: false };
      const accountVerdict = rateVerdict(RESERVE_LIMITS, account.value, now);
      if (accountVerdict.allowed) return { refused: null, uncounted: false };
      return this.throttled(context, 'account', accountVerdict.retryAfterSeconds);
    } catch {
      this.#logger.error({
        msg: 'inventory.reserve.rate-counters-unavailable',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return { refused: UNAVAILABLE, uncounted: false };
    }
  }

  /** The throttled answer; the log says which budget refused, never the origin or a count. */
  private throttled(
    context: CallContext,
    limit: 'origin' | 'account',
    retryAfterSeconds: number,
  ): { refused: RequestThrottled; uncounted: false } {
    this.#logger.warn({
      msg: 'inventory.reserve.throttled',
      metric: 'request.throttled',
      limit,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return { refused: { code: 'request.throttled', retryAfterSeconds }, uncounted: false };
  }

  /**
   * The two anti-hoarding alerts (design 5.4): structured warnings, ids only, never a refusal.
   * They run after the reservation committed, and the history read has a read-only unit of its own,
   * so a failure is logged and swallowed and cannot touch the reservation or its transaction.
   */
  private async warnOfHoarding(
    context: CallContext,
    reservationId: Id<'Reservation'>,
    { holder, lines, sellableBefore, now }: HoardingFacts,
  ): Promise<void> {
    const { market } = context;
    try {
      for (const line of lines) {
        const sellable = sellableBefore.get(`${line.offerId}/${line.variantId}`);
        if (sellable !== undefined && isLargeShare(line.quantity, sellable)) {
          this.#logger.warn({
            msg: 'inventory.reserve.large-share',
            metric: 'inventory.reserve.large-share',
            reservationId,
            holderAccountId: holder,
            offerId: line.offerId,
            variantId: line.variantId,
            quantity: line.quantity,
            sellableBefore: sellable,
            marketId: market.marketId,
            correlationId: context.correlationId,
          });
        }
      }
      const history = await this.deps.unitOfWork.run(
        market,
        async () =>
          ok(
            await this.deps.reservations.countAbandonedByHolder(
              market,
              holder,
              lines,
              now.subtract({ hours: REPEAT_RELEASE_HOURS }),
            ),
          ),
        { readOnly: true },
      );
      if (!history.ok) throw new Error('alert history unavailable');
      const counts = history.value;
      for (const line of lines) {
        const count = counts.get(`${line.offerId}/${line.variantId}`) ?? 0;
        if (isRepeatRelease(count)) {
          this.#logger.warn({
            msg: 'inventory.reserve.repeat-release',
            metric: 'inventory.reserve.repeat-release',
            reservationId,
            holderAccountId: holder,
            offerId: line.offerId,
            variantId: line.variantId,
            abandonedIn24h: count,
            marketId: market.marketId,
            correlationId: context.correlationId,
          });
        }
      }
    } catch {
      this.#logger.error({
        msg: 'inventory.reserve.alert-failed',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
  }

  /** Input shape: a checkout id and 1 to 50 distinct sell units with whole positive quantities. */
  private check(
    input: ReserveRequest,
  ): Result<{ checkoutRef: string; lines: CheckedLine[] }, ReserveFailure> {
    const fields: { path: string; code: string }[] = [];
    const checkoutRef = typeof input?.checkoutRef === 'string' ? parseId(input.checkoutRef) : null;
    if (checkoutRef === null || !checkoutRef.ok)
      fields.push({ path: 'checkoutRef', code: 'format' });
    if (!Array.isArray(input?.lines) || input.lines.length === 0) {
      fields.push({ path: 'lines', code: 'type' });
      return validationFailed(fields);
    }
    if (input.lines.length > MAX_RESERVE_LINES) return err({ code: 'batch.too-large' });
    const lines: CheckedLine[] = [];
    const seen = new Set<string>();
    for (const [at, raw] of (input.lines as readonly unknown[]).entries()) {
      const line = raw as { offerId?: unknown; variantId?: unknown; quantity?: unknown } | null;
      const offerId = typeof line?.offerId === 'string' ? parseId<'Offer'>(line.offerId) : null;
      const variantId =
        typeof line?.variantId === 'string' ? parseId<'Variant'>(line.variantId) : null;
      if (offerId === null || !offerId.ok)
        fields.push({ path: `lines.${at}.offerId`, code: 'format' });
      if (variantId === null || !variantId.ok) {
        fields.push({ path: `lines.${at}.variantId`, code: 'format' });
      }
      const quantity = line?.quantity;
      if (
        typeof quantity !== 'number' ||
        !Number.isSafeInteger(quantity) ||
        quantity < 1 ||
        quantity > MAX_STOCK_LEVEL
      ) {
        fields.push({ path: `lines.${at}.quantity`, code: 'range' });
      }
      if (
        offerId?.ok === true &&
        variantId?.ok === true &&
        typeof quantity === 'number' &&
        Number.isSafeInteger(quantity)
      ) {
        const key = `${offerId.value}/${variantId.value}`;
        if (seen.has(key)) fields.push({ path: `lines.${at}`, code: 'duplicate' });
        seen.add(key);
        lines.push({ offerId: offerId.value, variantId: variantId.value, quantity });
      }
    }
    if (fields.length > 0 || checkoutRef === null || !checkoutRef.ok)
      return validationFailed(fields);
    return ok({ checkoutRef: checkoutRef.value, lines });
  }

  private async place(
    context: CallContext,
    market: MarketContext,
    holder: Id<'Account'>,
    input: { checkoutRef: string; lines: CheckedLine[] },
    uncounted: boolean,
  ): Promise<Result<Placed, ReserveFailure>> {
    const { reservations, policies, ids, clock } = this.deps;
    const now = clock.now();

    // The holder's earlier ACTIVE reservation, expired or not. A live replay returns as it is.
    const previous = await reservations.findActiveByHolder(market, holder);
    if (
      previous !== null &&
      previous.isLiveAt(now) &&
      previous.matches(input.checkoutRef, input.lines)
    ) {
      return ok(viewOf(previous, true));
    }

    // The budget skipped this call as a live replay, but the reservation expired in between: it
    // would be a new, uncounted hold. Ask the caller to come again (counted this time).
    if (uncounted) return err(CONFLICT_RETRY);

    // The cool-down of a repeat abandoner (gap 5, option 5B): the holder's own ended holds of the
    // requested sell units, read before the stock locks (it depends on no stock row) and before
    // this call supersedes the previous reservation, so this call's own supersede never counts.
    const coolDownHours = policies.holdCoolDownHours(market);
    const ended = await reservations.endedHoldsOf(
      market,
      holder,
      input.lines,
      now.subtract({ hours: 2 * coolDownHours }),
    );
    const coolingDown = new Set(
      input.lines
        .map((line) => `${line.offerId}/${line.variantId}`)
        .filter((key) =>
          CoolDownPolicy.coolingDown({
            history: ended.get(key) ?? [],
            now,
            count: policies.holdCoolDownAbandonCount(market),
            hours: coolDownHours,
          }),
        ),
    );

    // Lock (L1, L2): one statement, ascending ids, before any write.
    const previousLines = previous?.state.lines ?? [];
    const sellUnits = distinctSellUnits([...input.lines, ...previousLines]);
    const { all: locked, known } = await lockSellUnitsOf(
      reservations,
      market,
      sellUnits,
      previousLines.map((line) => line.stockItemId),
    );

    // Supersede (design 3.1): guarded, so a release or expiry by another unit is not an error.
    if (previous !== null) {
      await reservations.releaseActive(market, previous.state.id, 'superseded', now);
    }

    // With the locks held, every read is a new statement (L3). The held sum is read by state: its
    // COMMITTED part also gives the base of the cross-account cap (5A).
    const byState = await reservations.heldByState(
      market,
      locked.map((item) => item.id),
      now,
    );
    const held = new Map(
      [...byState].map(([id, split]) => [id, split.active + split.committed] as const),
    );
    const limits = await reservations.purchaseLimits(
      market,
      input.lines.map((line) => line.offerId),
    );
    const priorities = await sellerPriorities(this.deps.inventories, market, locked);
    const defaultThreshold = policies.defaultLowStockThreshold(market);
    const failures: LineFailure[] = [];
    // First pass: the per-customer cap, which reads only public data (the status and `onlyLeft`,
    // design 5.1), checked before the allocation (Hassan finding 1).
    const passed: {
      readonly line: CheckedLine;
      readonly items: readonly (typeof locked)[number][];
      readonly availability: Availability;
    }[] = [];
    const sellableBefore = new Map<string, number>();
    for (const line of input.lines) {
      const items = locked.filter(
        (item) =>
          item.offerId === line.offerId && item.variantId === line.variantId && !item.retired,
      );
      if (items.length === 0) {
        const retired = known.some(
          (item) =>
            item.offerId === line.offerId && item.variantId === line.variantId && item.retired,
        );
        failures.push({
          offerId: line.offerId,
          variantId: line.variantId,
          reason: retired ? 'retired' : 'out',
        });
        continue;
      }
      const sellable = SellableCalculator.ofSellUnit(
        items.map((item) => ({
          onHand: item.onHand,
          held: held.get(item.id) ?? 0,
          retired: false,
        })),
      );
      sellableBefore.set(`${line.offerId}/${line.variantId}`, sellable);
      const threshold = priorities.thresholdOf(items[0]!.sellerId) ?? defaultThreshold;
      const availability = availabilityOf(sellable, threshold);
      const cap = CustomerCapPolicy.capOf({
        purchaseLimit: limits.get(line.offerId) ?? null,
        availability,
        lowStockThreshold: threshold,
        defaultCap: policies.defaultCustomerCap(market),
        lineCeiling: policies.maxLineQuantity(market),
      });
      if (line.quantity > cap) {
        failures.push({ offerId: line.offerId, variantId: line.variantId, reason: 'over-limit' });
        continue;
      }
      passed.push({ line, items, availability });
    }

    // The cross-account cap of a low sell unit (gap 5, option 5A): one more statement, only when a
    // line is low, for the holds placed within the counting window (from each line's placement,
    // so a change of the reservation duration does not shift it).
    const lowItems = passed
      .filter((entry) => entry.availability.status === 'low')
      .flatMap((entry) => entry.items.map((item) => item.id));
    const counted =
      lowItems.length === 0
        ? new Map<Id<'StockItem'>, number>()
        : await reservations.countedUnpaid(
            market,
            lowItems,
            now,
            now.subtract({ minutes: policies.unpaidHoldCountMinutes(market) }),
          );
    const requests: AllocationRequest[] = [];
    for (const { line, items, availability } of passed) {
      if (coolingDown.has(`${line.offerId}/${line.variantId}`)) {
        failures.push({ offerId: line.offerId, variantId: line.variantId, reason: 'cooling-down' });
        continue;
      }
      // The policy applies to `low` only; it is asked for every line so the rule stays in one place.
      const allowed = UnpaidHoldCapPolicy.allows({
        availability,
        // Not yet paid for: on hand minus COMMITTED, summed over the sell unit's items.
        unpaidBase: items.reduce(
          (sum, item) => sum + Math.max(0, item.onHand - (byState.get(item.id)?.committed ?? 0)),
          0,
        ),
        countedUnpaid: items.reduce((sum, item) => sum + (counted.get(item.id) ?? 0), 0),
        requested: line.quantity,
        sharePercent: policies.unpaidHoldSharePercent(market),
      });
      if (!allowed) {
        failures.push({ offerId: line.offerId, variantId: line.variantId, reason: 'held' });
        continue;
      }
      requests.push({
        offerId: line.offerId,
        variantId: line.variantId,
        quantity: line.quantity,
        candidates: [...items]
          .sort((a, b) => priorities.rankOf(a) - priorities.rankOf(b))
          .map((item) => ({
            stockItemId: item.id,
            sellable: SellableCalculator.ofItem(item.onHand, held.get(item.id) ?? 0),
          })),
      });
    }
    // Every remaining line is allocated even when another already failed, so the answer names all
    // failing lines at once (design 4.2 step 7).
    const allocated = AllocationPolicy.allocate(requests);
    if (!allocated.ok) failures.push(...allocated.failures);
    if (failures.length > 0 || !allocated.ok) return err(insufficientOf(input.lines, failures));

    const reservation = Reservation.place({
      id: ids.next<'Reservation'>(),
      holderAccountId: holder,
      checkoutRef: input.checkoutRef,
      lines: allocated.allocations.map((allocation) => ({
        id: ids.next<'ReservationLine'>(),
        offerId: allocation.offerId,
        variantId: allocation.variantId,
        stockItemId: allocation.stockItemId,
        quantity: allocation.quantity,
      })),
      now,
      duration: Temporal.Duration.from({ minutes: policies.reservationMinutes(market) }),
    });
    if ((await reservations.insert(market, reservation)) === 'holder-conflict') {
      // A racing reserve of the same holder committed first; nothing is held (design 4.2).
      return err(CONFLICT_RETRY);
    }
    await recomputeSellUnitSignals(this.deps, context, market, locked, sellUnits, now);
    return ok({
      ...viewOf(reservation, false),
      hoarding: { holder, lines: input.lines, sellableBefore, now },
    });
  }
}

/** What the alerts need after the commit: the lines asked for and the sellable before them. */
interface HoardingFacts {
  readonly holder: Id<'Account'>;
  readonly lines: readonly CheckedLine[];
  readonly sellableBefore: ReadonlyMap<string, number>;
  readonly now: Temporal.Instant;
}

type Placed = ReserveResult & {
  readonly replayed: boolean;
  /** Set only for a new reservation, never for a replay. */
  readonly hoarding?: HoardingFacts;
};

function viewOf(reservation: Reservation, replayed: boolean): Placed {
  return {
    reservationId: reservation.state.id,
    expiresAt: reservation.state.expiresAt,
    lines: reservation.state.lines.map((line) => ({
      offerId: line.offerId,
      variantId: line.variantId,
      reservationLineId: line.id,
    })),
    replayed,
  };
}
