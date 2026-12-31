import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { PayoutFundingAlert } from '../../../platform/security-events/security-event-catalogue';
import type { PayoutDependencies } from './payout-dependencies';
import type { MoneyView, PayoutFailure } from './payout-admin-flow';
import type { FundingOutcome } from '../domain/payout';
import type { FundingCheck, WaitingAboveLimit } from './ports/payout-funding.repository';
import type { PlatformBalance } from './ports/payout-gateways';

// The platform's Stripe balance and the payouts of one run (accounting 1.1; design 4.15). Stripe
// refuses a transfer the balance does not cover and does not try it again, so the run reads the
// balance first and sends only what it covers. What does not fit waits; no payout is ever cut.

/** The same trouble alerts at most once in this time. */
export const FUNDING_ALERT_EVERY = Temporal.Duration.from({ hours: 4 });
/** After Stripe refused for lack of balance, nothing is sent for this long, whatever is read. */
export const REFUSAL_PAUSE = Temporal.Duration.from({ hours: 1 });

const isWithin = (
  since: Temporal.Instant | null | undefined,
  span: Temporal.Duration,
  now: Temporal.Instant,
): boolean => since != null && Temporal.Instant.compare(since.add(span), now) > 0;

/** The balance the run may use, or null when it cannot be read or is in another currency. */
async function readBalance(
  deps: PayoutDependencies,
  context: CallContext,
  currency: string,
): Promise<PlatformBalance | null> {
  let balance: PlatformBalance | 'unavailable';
  try {
    balance = await deps.payments.platformBalance(context);
  } catch {
    return null;
  }
  return balance === 'unavailable' || balance.currency !== currency ? null : balance;
}

/**
 * The last check, and the money of the payouts being sent. Read before the balance: a payout that
 * the reconcile job settles between the two reads is then taken off twice, never forgotten.
 */
async function readStored(
  deps: PayoutDependencies,
  market: MarketContext,
  currency: string,
): Promise<{ readonly last: FundingCheck | null; readonly instructing: bigint }> {
  const read = await deps.unitOfWork.run(
    market,
    async () =>
      ok({
        last: await deps.funding.find(market, currency),
        instructing: await deps.payouts.sumInstructing(market, currency),
      }),
    { readOnly: true },
  );
  if (!read.ok) throw new Error('the payouts being sent cannot be read');
  return read.value;
}

/**
 * The money one run may send. The run asks {@link covers} in the order the payouts have waited, the
 * earliest slot first. The first one that does not fit closes the queue, so a smaller one never
 * overtakes it and a large one is never passed over for ever. One exception: a transfer an admin
 * let go above the limit has no upper bound, so it waits without closing the queue.
 */
export class PayoutFunding {
  /** What is left to send; null when nothing may be sent at all. */
  #left: bigint | null;
  #closed = false;
  #sent = 0n;
  #waiting = 0n;
  #count = 0;
  /** The permitted transfers above the limit that wait; the first is the one that waited longest. */
  #aboveLimit: WaitingAboveLimit | null = null;
  #refusedAt: Temporal.Instant | undefined;

  private constructor(
    private readonly deps: PayoutDependencies,
    private readonly context: CallContext,
    private readonly now: Temporal.Instant,
    private readonly currency: string | null,
    private readonly balance: PlatformBalance | null,
    private readonly last: FundingCheck | null,
    instructing: bigint,
  ) {
    // A payout being sent may or may not have left the balance yet: it is taken off.
    this.#left = balance === null ? null : balance.availableMinor - instructing;
    if (isWithin(last?.refusedAt, REFUSAL_PAUSE, now)) this.#closed = true;
  }

  /** Reads the balance once, before anything is sent. */
  static async open(
    deps: PayoutDependencies,
    context: CallContext,
    now: Temporal.Instant,
  ): Promise<PayoutFunding> {
    const { market } = context;
    // Without payments' config nothing can be sent, and there is no currency to ask about.
    const currency = deps.payoutPolicy.limits(market)?.currency ?? null;
    if (currency === null) return new PayoutFunding(deps, context, now, null, null, null, 0n);
    const { last, instructing } = await readStored(deps, market, currency);
    const balance = await readBalance(deps, context, currency);
    return new PayoutFunding(deps, context, now, currency, balance, last, instructing);
  }

  /** Whether this transfer may be sent now. */
  covers(transfer: bigint): boolean {
    return !this.#closed && this.#left !== null && transfer <= this.#left;
  }

  /** The payout is ready and waits for money; `permitted` is one an admin let go already. */
  wait(transfer: bigint, limit: bigint, permitted?: Id<'Payout'>): void {
    this.#waiting += transfer;
    this.#count += 1;
    if (transfer <= limit) this.#closed = true;
    else if (permitted !== undefined) {
      const first = this.#aboveLimit ?? { payoutId: permitted, amountMinor: transfer, count: 0 };
      this.#aboveLimit = { ...first, count: first.count + 1 };
    }
  }

  /**
   * What must be added so that every payout that waits can go, the permitted ones above the limit
   * too: smaller ones pass those as long as money is short. Null when the balance does not say.
   */
  get #missing(): bigint | null {
    if (this.#left === null || this.#waiting <= this.#left) return null;
    return this.#waiting - this.#left;
  }

  /** The payout is about to be sent: its money is gone unless payments says otherwise. */
  spend(transfer: bigint): void {
    this.#sent += transfer;
    if (this.#left !== null) this.#left -= transfer;
  }

  /** Nothing was sent, for certain. */
  giveBack(transfer: bigint): void {
    this.#sent -= transfer;
    if (this.#left !== null) this.#left += transfer;
  }

  /** Stripe refused it for lack of balance: the balance read is wrong, so nothing else is sent. */
  refused(transfer: bigint): void {
    this.giveBack(transfer);
    this.#waiting += transfer;
    this.#count += 1;
    this.#closed = true;
    this.#refusedAt = this.now;
  }

  get waitingCount(): number {
    return this.#count;
  }

  /**
   * Writes what the run found and, when payouts wait for money, raises an alert in the same unit
   * (at most one in {@link FUNDING_ALERT_EVERY} for each kind of trouble). Answers whether it did.
   */
  async save(): Promise<boolean> {
    const { currency, balance, last, now } = this;
    if (currency === null) return false;
    const outcome =
      balance === null ? ('unreadable' as const) : this.#count > 0 ? ('short' as const) : 'enough';
    const lastAlert = outcome === 'unreadable' ? last?.unreadableAlertedAt : last?.shortAlertedAt;
    const alert = this.#count > 0 && !isWithin(lastAlert, FUNDING_ALERT_EVERY, now);
    const { market } = this.context;
    await this.deps.unitOfWork.run<true, never>(market, async () => {
      await this.deps.funding.save(market, {
        currency,
        checkedAt: balance?.readAt ?? now,
        outcome,
        availableMinor: balance?.availableMinor ?? null,
        pendingMinor: balance?.pendingMinor ?? null,
        neededMinor: this.#sent + this.#waiting,
        waitingMinor: this.#waiting,
        waitingCount: this.#count,
        missingMinor: this.#missing,
        aboveLimit: this.#aboveLimit,
        ...(this.#refusedAt === undefined ? {} : { refusedAt: this.#refusedAt }),
        shortAlertedAt: alert && outcome === 'short' ? now : (last?.shortAlertedAt ?? null),
        unreadableAlertedAt:
          alert && outcome === 'unreadable' ? now : (last?.unreadableAlertedAt ?? null),
      });
      if (alert) {
        const reason = outcome === 'unreadable' ? 'balance-unreadable' : 'balance-short';
        await this.deps.securityEvents.record(
          this.context,
          PayoutFundingAlert.event({ payload: { reason } }),
        );
      }
      return ok(true as const);
    });
    return alert;
  }
}

/**
 * Whether the balance covers every payout that is being sent. The reconcile job asks before it
 * makes a first call of its own: those payouts were covered when the run chose them, and the money
 * may have left since. Unknown is no, and so is the hour after a refusal.
 */
export async function coversInstructing(
  deps: PayoutDependencies,
  context: CallContext,
): Promise<boolean> {
  const { market } = context;
  const currency = deps.payoutPolicy.limits(market)?.currency ?? null;
  if (currency === null) return false;
  const { last, instructing } = await readStored(deps, market, currency);
  if (isWithin(last?.refusedAt, REFUSAL_PAUSE, deps.clock.now())) return false;
  const balance = await readBalance(deps, context, currency);
  return balance !== null && instructing <= balance.availableMinor;
}

/** After this long without a new check (two runs) the last one says nothing about now. */
export const CHECK_IS_CURRENT_FOR = Temporal.Duration.from({ minutes: 30 });

export interface PayoutFundingView {
  readonly checkedAt: Temporal.Instant;
  /** False when the run has not checked for {@link CHECK_IS_CURRENT_FOR}. */
  readonly current: boolean;
  readonly outcome: FundingOutcome;
  /** Null when the balance could not be read: not available, never zero. */
  readonly available: MoneyView | null;
  readonly pending: MoneyView | null;
  readonly needed: MoneyView;
  readonly waiting: MoneyView;
  readonly waitingCount: number;
  /** What must be added before all that wait can go; null when nothing waits or it is not known. */
  readonly missing: MoneyView | null;
  /** The transfers permitted above the limit that wait: the first of them, and how many. */
  readonly aboveLimit: {
    readonly payoutId: Id<'Payout'>;
    readonly amount: MoneyView;
    readonly count: number;
  } | null;
}

/** What the last run found, for an admin; null before the first one. Asks Stripe nothing. */
export async function viewPayoutFunding(
  deps: PayoutDependencies,
  { market }: CallContext,
): Promise<Result<PayoutFundingView | null, PayoutFailure>> {
  const currency = deps.payoutPolicy.limits(market)?.currency ?? null;
  if (currency === null) return ok(null);
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.funding.find(market, currency)),
    { readOnly: true },
  );
  if (!read.ok) return err(read.error);
  const check = read.value;
  if (check === null) return ok(null);
  const money = (amountMinor: bigint): MoneyView => ({ amountMinor, currency });
  const orNull = (amount: bigint | null) => (amount === null ? null : money(amount));
  return ok({
    checkedAt: check.checkedAt,
    current: isWithin(check.checkedAt, CHECK_IS_CURRENT_FOR, deps.clock.now()),
    outcome: check.outcome,
    available: orNull(check.availableMinor),
    pending: orNull(check.pendingMinor),
    needed: money(check.neededMinor),
    waiting: money(check.waitingMinor),
    waitingCount: check.waitingCount,
    missing: orNull(check.missingMinor),
    aboveLimit:
      check.aboveLimit === null
        ? null
        : {
            payoutId: check.aboveLimit.payoutId,
            amount: money(check.aboveLimit.amountMinor),
            count: check.aboveLimit.count,
          },
  });
}
