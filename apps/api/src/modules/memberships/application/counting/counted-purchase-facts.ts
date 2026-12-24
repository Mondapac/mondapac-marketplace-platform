import { money } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { countingWindow } from '../../domain/counting/purchase-totals';
import type { PurchaseQuestion } from '../../domain/evaluation/conditions';
import type { MarketFacts } from '../ports/market-facts';
import type { PurchaseFacts } from '../ports/purchase-facts';
import { readPurchaseTotals } from './counting-flow';

/** {@link PurchaseFacts} from the order counting: the rows of `memberships.club_counted_orders`. */
export class CountedPurchaseFacts implements PurchaseFacts {
  constructor(
    private readonly deps: Parameters<typeof readPurchaseTotals>[0],
    private readonly markets: MarketFacts,
  ) {}

  totals(
    market: MarketContext,
    accountId: Id<'Account'>,
    zone: string,
    { days, lastDay, until, minimumOrderMinor }: PurchaseQuestion,
  ) {
    const { since } = countingWindow(lastDay, days, zone);
    const minimum = money(BigInt(minimumOrderMinor), this.markets.of(market).currency);
    return readPurchaseTotals(this.deps, market, accountId, { since, until }, minimum);
  }
}
