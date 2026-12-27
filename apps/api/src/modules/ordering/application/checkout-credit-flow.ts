import { Logger } from '@nestjs/common';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Money } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { creditOf, type OrderState } from '../domain/order';
import { usableCredit } from '../domain/store-credit';
import type { CreditSpendCheck, IdentityFacade } from '../../identity';
import type { WalletFacade } from '../../wallet';
import type { OrderRepository } from './ports/order.repository';
import type { OrderingPolicy } from './ports/ordering-policy';

// Store credit at checkout (marketing 3.1b part 3), as the buyer's own session: what they could use,
// the hold of it once their order is stored, and its release when checkout gives the order up. The
// credit is taken or given back later by the system (credit-payment-flow.ts).

const logger = new Logger('CheckoutCredit');

interface CreditDependencies {
  readonly policy: Pick<OrderingPolicy, 'storeCredit'>;
  readonly wallet: Pick<WalletFacade, 'ownSpendableCredit' | 'holdOwnCredit' | 'releaseOwnCredit'>;
}

interface CreditReadDependencies extends CreditDependencies {
  readonly identity: Pick<IdentityFacade, 'ownAccountTiedToSeller'>;
}

/** The most the buyer could use on a checkout of this total, with what they have. */
export interface CheckoutCredit {
  /** What the wallet lets them spend now. */
  readonly available: Money;
  /** What this order would use; the card pays the rest. */
  readonly usable: Money;
  /** Held already for orders they have not finished paying. */
  readonly held: Money;
  /** The hold may take no promo credit: `available` and `usable` hold none. Never shown. */
  readonly withoutPromo: boolean;
}

/**
 * The hold outlives the payment window by this much, so the sweep of unpaid orders (an hour after
 * the window) always settles the order before its hold can expire.
 */
const HOLD_AFTER_WINDOW = Temporal.Duration.from({ hours: 3 });

/**
 * What the buyer could use on an order of `total`. Null when credit cannot be used at all: the
 * Market has not switched it on, or no wallet of theirs may spend now. `unreadable` when the wallet
 * did not answer.
 *
 * A buyer who belongs to the team of one of `sellerIds`, the shops of the order, uses no promo credit
 * on any part of it (R7): the platform pays promo credit, and a shop must not sell to itself with it.
 * Credit from refunds is the buyer's own money and stays usable. `unreadable` too when identity cannot
 * say whether they belong to one.
 */
export async function readCheckoutCredit(
  deps: CreditReadDependencies,
  context: CallContext,
  total: Money,
  sellerIds: readonly Id<'Seller'>[],
): Promise<CheckoutCredit | null | 'unreadable'> {
  const rules = deps.policy.storeCredit(context.market);
  if (rules === null) return null;
  const read = await deps.wallet.ownSpendableCredit(context).catch(() => null);
  if (read === null) return 'unreadable';
  // An admin acting as the buyer never sees or spends the buyer's credit.
  if (!read.ok) return read.error.code === 'access.denied' ? null : 'unreadable';
  if (read.value === null) return null;
  const { spendable, withoutPromo, held } = read.value;
  if (spendable.currency !== total.currency) return 'unreadable';
  // Without promo credit there is nothing to ask, and the hold takes none that arrives meanwhile.
  const tied =
    spendable.amount === withoutPromo.amount || (await tiedToOneOf(deps, context, sellerIds));
  if (tied === 'unknown') return 'unreadable';
  const available = tied ? withoutPromo : spendable;
  return {
    available,
    usable: money(
      usableCredit(available.amount, total.amount, rules.minimumCardMinor),
      total.currency,
    ),
    held,
    withoutPromo: tied,
  };
}

/** Whether the buyer belongs, or belonged, to the team of one of these shops; `unknown` when identity cannot say. */
async function tiedToOneOf(
  deps: CreditReadDependencies,
  context: CallContext,
  sellerIds: readonly Id<'Seller'>[],
): Promise<boolean | 'unknown'> {
  for (const sellerId of sellerIds) {
    // `ever`: a removed member is not an outside buyer either, as in the sales ranks.
    const tied = await deps.identity
      .ownAccountTiedToSeller(context, sellerId, 'ever')
      .catch(() => null);
    if (tied === null || !tied.ok) {
      logger.warn({
        msg: 'ordering.checkout-credit.linked-shop-unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return 'unknown';
    }
    if (tied.value) return true;
  }
  return false;
}

interface CreditSpendDependencies {
  readonly wallet: Pick<WalletFacade, 'ownSpendConfirmLimit'>;
  readonly policy: Pick<OrderingPolicy, 'storeCredit'>;
  readonly identity: Pick<IdentityFacade, 'creditSpendCheck'>;
  readonly orders: Pick<OrderRepository, 'creditSpentSince'>;
  readonly unitOfWork: Pick<UnitOfWork, 'run'>;
  readonly clock: Pick<Clock, 'now'>;
}

/** The credit of one account's orders is added up over this long for the Market's limit. */
const SPENT_WITHIN = Temporal.Duration.from({ hours: 24 });

/**
 * Whether the buyer may spend `amount` more of their credit now (marketing 3.1e): identity answers it
 * from their session's confirmation and the last change of their sign-in details; ordering only adds
 * up the credit of the last 24 hours, so that several orders do not pass the Market's limit. A stored
 * order is in that sum already, so it is asked again with an `amount` of zero.
 * `unavailable` when either could not be read: the caller refuses the credit, never allows it.
 */
export async function checkCreditSpend(
  deps: CreditSpendDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  amount: Money,
): Promise<CreditSpendCheck | 'unavailable'> {
  const { market } = context;
  if (deps.policy.storeCredit(market) === null) return 'unavailable';
  try {
    const spent = await deps.unitOfWork.run<bigint, never>(
      market,
      async () =>
        ok(
          await deps.orders.creditSpentSince(
            market,
            accountId,
            deps.clock.now().subtract(SPENT_WITHIN),
          ),
        ),
      { readOnly: true },
    );
    const limit = await deps.wallet.ownSpendConfirmLimit(context);
    if (spent.ok && limit.ok) {
      const checked = await deps.identity.creditSpendCheck(context, {
        aboveLimit: spent.value + amount.amount > limit.value.amount,
      });
      if (checked.ok) return checked.value;
    }
  } catch {
    // Reported below with every other missing answer.
  }
  logger.warn({
    msg: 'ordering.checkout-credit.spend-check-unavailable',
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
  return 'unavailable';
}

/**
 * Holds the credit of the stored order. `refused`: the wallet said no (the balance moved, or it was
 * stopped); `unknown`: no answer, so the hold may exist. Either way nothing was charged and the
 * caller gives the order up; the cancelled order's event releases a hold that does exist.
 */
export async function holdCheckoutCredit(
  deps: CreditDependencies,
  context: CallContext,
  order: OrderState,
  withoutPromo: boolean,
): Promise<'held' | 'refused' | 'unknown'> {
  const held = await deps.wallet
    .holdOwnCredit(context, {
      orderId: order.id,
      amount: money(creditOf(order), order.total.currency),
      expiresAt: order.paymentExpiresAt.add(HOLD_AFTER_WINDOW),
      withoutPromo,
      idempotencyKey: `ordering:${order.id}:credit-hold`,
    })
    .catch(() => null);
  if (held === null) return 'unknown';
  if (held.ok) return 'held';
  const { code } = held.error;
  logger.warn({
    msg: 'ordering.checkout-credit.not-held',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
    orderId: order.id,
    code,
  });
  return code === 'wallet.unavailable' || code === 'access.unavailable' ? 'unknown' : 'refused';
}

/**
 * Gives the credit back at once when checkout cancelled its own order (a declined card), so the
 * buyer can try again with it. Best effort, with the key of the cancelled order's event, which does
 * the same a moment later.
 */
export async function releaseCheckoutCredit(
  deps: CreditDependencies,
  context: CallContext,
  order: OrderState,
): Promise<void> {
  if (creditOf(order) === 0n) return;
  await deps.wallet
    .releaseOwnCredit(context, {
      orderId: order.id,
      idempotencyKey: `ordering:${order.id}:credit-release`,
    })
    .catch(() => undefined);
}
