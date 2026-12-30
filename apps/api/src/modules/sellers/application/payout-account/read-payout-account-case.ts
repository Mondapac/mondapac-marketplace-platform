import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { isPastDue, stopsNewSales } from '../../domain/payout-account-case';
import type {
  PayoutAccountCaseRepository,
  PayoutAccountPolicy,
} from '../ports/payout-account-cases';

export interface PayoutAccountCaseReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly payoutAccountCases: PayoutAccountCaseRepository;
  readonly payoutAccountPolicy: PayoutAccountPolicy;
  readonly clock: Clock;
}

/** Where a seller stands without a payout account. */
export interface PayoutAccountCaseView {
  /**
   * `none`: nothing follows. `asked`: it is asked to finish the account, and sells. `checking`: Stripe
   * checks what it gave, and it sells. `stopped`: buyers cannot buy from it.
   */
  readonly state: 'none' | 'asked' | 'checking' | 'stopped';
  /** Null when `none`. */
  readonly details: {
    readonly openedAt: Temporal.Instant;
    /** The first moment after the last day to finish the account, in `timeZone`. */
    readonly dueAt: Temporal.Instant;
    readonly timeZone: string;
    /** New sales stop at `dueAt`; false: it is only a reminder. */
    readonly stops: boolean;
    /** The last day has passed, whether or not anything stopped. */
    readonly pastDue: boolean;
    /** The first mail went out; until then nothing stops. */
    readonly told: boolean;
    /** When a person was asked to review the case; null: not yet. */
    readonly reviewSince: Temporal.Instant | null;
    /** When a person will be asked; null: not planned, or not while Stripe checks. */
    readonly reviewAt: Temporal.Instant | null;
  } | null;
}

/**
 * The state of the seller's open case, with the rule as it is now, as the may-sell contract reads it:
 * the panel never says that sales are stopped when they are not. A fault throws.
 */
export async function payoutAccountCaseViewOf(
  deps: PayoutAccountCaseReadDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<PayoutAccountCaseView> {
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () =>
      ok((await deps.payoutAccountCases.openOf(market, [sellerId])).get(sellerId) ?? null),
    { readOnly: true },
  );
  if (!read.ok) throw new Error('the payout account case could not be read');
  const open = read.value;
  if (open === null) return { state: 'none', details: null };
  const { whenMissing } = await deps.payoutAccountPolicy.rule(context);
  // The job closes the case within minutes.
  if (whenMissing === 'nothing') return { state: 'none', details: null };
  const now = deps.clock.now();
  const stops = open.stops && whenMissing === 'stop-sales';
  const { openedAt, dueAt, timeZone, checking } = open;
  return {
    state: checking ? 'checking' : stops && stopsNewSales(open, now) ? 'stopped' : 'asked',
    details: {
      openedAt,
      dueAt,
      timeZone,
      stops,
      pastDue: isPastDue(open, now),
      told: open.toldAt !== null,
      reviewSince: open.reviewNoticeAt,
      reviewAt:
        stops &&
        !checking &&
        open.reviewAt !== null &&
        now.epochMilliseconds < open.reviewAt.epochMilliseconds
          ? open.reviewAt
          : null,
    },
  };
}
