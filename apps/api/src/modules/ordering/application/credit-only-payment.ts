import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { orderCoveredByCreditEvent } from '../domain/events';
import { cardDueOf, creditOf } from '../domain/order';
import type { OrderingDependencies, PaymentStep } from './checkout-flow';
import { FINISH_AFTER } from './payment-flow';

/** An order store credit pays in full is authorised at once: no bank has anything to ask. */
export interface CreditOnlyAnswer {
  readonly status: 'authorised';
}

/**
 * The payment step of an order store credit pays in full (marketing 3.1c): no card, no Stripe. The
 * checkout has held the credit when `charge` runs, so the order is marked authorised in the unit
 * that would link a PaymentIntent, together with the event whose subscriber confirms it as the
 * system, the way Stripe's signed event does for a card, and with the time the worker looks at it if
 * that event is lost.
 */
export function creditOnlyStep(
  deps: OrderingDependencies,
  context: CallContext,
  precheck: PaymentStep<CreditOnlyAnswer>['precheck'],
): PaymentStep<CreditOnlyAnswer> {
  return {
    credit: 'spend',
    precheck,
    charge: ({ order }) =>
      Promise.resolve(
        // Never without the whole amount: the precheck compared both amounts with the buyer's.
        creditOf(order) === 0n || cardDueOf(order) !== 0n
          ? err({ code: 'ordering.payment-unavailable' } as const)
          : ok({
              link: (fresh) => ({ ...fresh, paymentState: 'authorised' as const }),
              isLinked: (fresh) => fresh.paymentState === 'authorised',
              linked: async (saved) => {
                const now = deps.clock.now();
                await deps.orders.schedulePaymentFinish(
                  context.market,
                  saved.id,
                  now.add(FINISH_AFTER),
                );
                await deps.outbox.append(context, [orderCoveredByCreditEvent(saved, now)]);
              },
              answer: { status: 'authorised' as const },
            }),
      ),
    // Nothing was opened at a provider; the cancelled order's event releases the credit.
    undo: () => Promise.resolve(),
  };
}
