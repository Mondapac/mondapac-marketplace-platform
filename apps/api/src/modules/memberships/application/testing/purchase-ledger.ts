import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PurchaseTotals } from '../../domain/counting/purchase-totals';
import type { PurchaseQuestion } from '../../domain/evaluation/conditions';
import type { PurchaseFacts } from '../ports/purchase-facts';

interface Bought {
  readonly at: Temporal.Instant;
  readonly goods: number;
  refunded: number;
  /** Refunded for a fault of the seller or the delivery. */
  fault: number;
}

/**
 * What one buyer bought, answering the evaluator's questions as the order counting does: whole
 * calendar days of the zone, every refund out of `earned`, those for a fault left in `holding`.
 */
export class PurchaseLedger implements PurchaseFacts {
  readonly bought: Bought[] = [];
  /** Set to answer nothing, or to throw. */
  failure: 'unavailable' | 'throws' | null = null;

  buy(at: string | Temporal.Instant, goods: number): this {
    this.bought.push({ at: Temporal.Instant.from(at), goods, refunded: 0, fault: 0 });
    return this;
  }

  /** Refunds the order bought `index`-th. */
  refund(index: number, amount: number, fault = false): this {
    const order = this.bought[index]!;
    if (fault) order.fault += amount;
    else order.refunded += amount;
    return this;
  }

  answer(zone: string, { lastDay, until, days, minimumOrderMinor }: PurchaseQuestion) {
    const since = lastDay
      .toZonedDateTimeISO(zone)
      .toPlainDate()
      .subtract({ days: days - 1 })
      .toZonedDateTime(zone)
      .toInstant();
    const inWindow = this.bought.filter(
      ({ at }) =>
        Temporal.Instant.compare(at, since) >= 0 && Temporal.Instant.compare(at, until) < 0,
    );
    const sum = (kept: (order: Bought) => number) => {
      const counted = inWindow.map(kept).filter((left) => left > 0 && left >= minimumOrderMinor);
      return { spend: BigInt(counted.reduce((a, b) => a + b, 0)), orders: counted.length };
    };
    return {
      earned: sum((order) => order.goods - order.refunded - order.fault),
      holding: sum((order) => order.goods - order.refunded),
    } satisfies PurchaseTotals;
  }

  totals(_market: MarketContext, _accountId: Id<'Account'>, zone: string, ask: PurchaseQuestion) {
    if (this.failure === 'throws') return Promise.reject(new Error('counting is down'));
    return Promise.resolve(this.failure ?? this.answer(zone, ask));
  }
}
