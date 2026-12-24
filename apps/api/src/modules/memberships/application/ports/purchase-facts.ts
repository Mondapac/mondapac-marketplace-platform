import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PurchaseTotals } from '../../domain/counting/purchase-totals';
import type { PurchaseQuestion } from '../../domain/evaluation/conditions';

/**
 * What a buyer bought in a period, from the order counting (build PR 1.1): `days` calendar days of
 * `zone`, the last one the day of `lastDay`, deliveries before `until` only; amounts in the
 * Market's currency. Called outside a unit. `'unavailable'` when it cannot answer: the evaluator
 * then changes nothing.
 */
export interface PurchaseFacts {
  totals(
    market: MarketContext,
    accountId: Id<'Account'>,
    zone: string,
    question: PurchaseQuestion,
  ): Promise<PurchaseTotals | 'unavailable'>;
}

export const PURCHASE_FACTS = Symbol('PURCHASE_FACTS');
