import { Logger } from '@nestjs/common';
import { money, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Money } from '@mondapac/shared-kernel';
import { creditOf, type OrderState } from '../domain/order';
import { usableCredit } from '../domain/store-credit';
import type { WalletFacade } from '../../wallet';
import type { OrderingPolicy } from './ports/ordering-policy';

// Store credit at checkout (marketing 3.1b part 3), as the buyer's own session: what they could use,
// the hold of it once their order is stored, and its release when checkout gives the order up. The
// credit is taken or given back later by the system (credit-payment-flow.ts).

const logger = new Logger('CheckoutCredit');

interface CreditDependencies {
  readonly policy: Pick<OrderingPolicy, 'storeCredit'>;
  readonly wallet: Pick<WalletFacade, 'ownSpendableCredit' | 'holdOwnCredit' | 'releaseOwnCredit'>;
}

/** The most the buyer could use on a checkout of this total, with what they have. */
export interface CheckoutCredit {
  /** What the wallet lets them spend now. */
  readonly available: Money;
  /** What this order would use; the card pays the rest. */
  readonly usable: Money;
  /** Held already for orders they have not finished paying. */
  readonly held: Money;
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
 */
export async function readCheckoutCredit(
  deps: CreditDependencies,
  context: CallContext,
  total: Money,
): Promise<CheckoutCredit | null | 'unreadable'> {
  const rules = deps.policy.storeCredit(context.market);
  if (rules === null) return null;
  const read = await deps.wallet.ownSpendableCredit(context).catch(() => null);
  if (read === null) return 'unreadable';
  // An admin acting as the buyer never sees or spends the buyer's credit.
  if (!read.ok) return read.error.code === 'access.denied' ? null : 'unreadable';
  if (read.value === null) return null;
  const { spendable, held } = read.value;
  if (spendable.currency !== total.currency) return 'unreadable';
  // An order wholly paid by credit has no card payment to confirm it: until that is built (3.1c) the
  // card always pays its minimum.
  const most = spendable.amount < total.amount ? spendable.amount : total.amount - 1n;
  return {
    available: spendable,
    usable: money(usableCredit(most, total.amount, rules.minimumCardMinor), total.currency),
    held,
  };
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
): Promise<'held' | 'refused' | 'unknown'> {
  const held = await deps.wallet
    .holdOwnCredit(context, {
      orderId: order.id,
      amount: money(creditOf(order), order.total.currency),
      expiresAt: order.paymentExpiresAt.add(HOLD_AFTER_WINDOW),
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
