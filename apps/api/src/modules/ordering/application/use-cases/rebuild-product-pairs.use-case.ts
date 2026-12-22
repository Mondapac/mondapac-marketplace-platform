import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MAX_UNIT_TIMEOUT_MS,
  type UnitOfWork,
} from '../../../../platform/unit-of-work/unit-of-work';
import { BOUGHT_TOGETHER_WINDOW_DAYS } from '../../contracts';
import { MAX_COUNTER_ENTRIES } from '../../domain/offer-pairs';
import { ProductPairCounter, countedProducts } from '../../domain/product-pairs';
import type { OrderProducts } from '../ports/order-products';
import type {
  OfferSalesRankStore,
  PaidOrderCursor,
  StaffTiesReader,
} from '../ports/offer-sales-ranks.store';
import type { ProductPairStore } from '../ports/product-pairs.store';
import { toExclusions } from './rebuild-offer-sales-ranks.use-case';

export interface RebuildProductPairsDependencies {
  readonly unitOfWork: UnitOfWork;
  /** The paid orders, read as the sales ranking reads them (cancelled parts left out). */
  readonly orders: Pick<OfferSalesRankStore, 'paidOrders'>;
  readonly pairs: ProductPairStore;
  readonly staffTies: StaffTiesReader;
  /** Each line's product, from catalog (a deleted Offer still answers). */
  readonly products: OrderProducts;
  readonly clock: Clock;
  /** The counter's ceiling; {@link MAX_COUNTER_ENTRIES} unless a test lowers it. */
  readonly maxCounterEntries?: number;
}

/** Paid orders read per page while counting. */
export const PRODUCT_PAIR_ORDER_PAGE_SIZE = 1000;

export interface ProductPairsRebuilt {
  /** Rows stored. */
  readonly rows: number;
  /** Paid orders read in the 90-day window. */
  readonly orders: number;
  /** Orders that added nothing because their buyer is tied to staff or to every line's seller. */
  readonly excludedOrders: number;
  /** Orders left out because they hold too many distinct products. */
  readonly skippedLargeOrders: number;
}

export type ProductPairsRebuildFailure = { readonly code: 'ordering.product-pairs-too-many' };

/**
 * `ordering.rebuild-product-pairs` (related products phase 1): for one Market, counts the product
 * pairs that at least 3 distinct buyer accounts bought together, in one paid order each, over the
 * 90 days before the Clock's now (by confirmation time; lines of cancelled seller orders do not
 * count), and replaces the Market's product pair table with them. Counted per PRODUCT: every
 * line's Offer is mapped to its product through catalog's facade, so the Offers of one product
 * count together. A buyer tied to a seller's team is not counted for that seller's lines, a buyer
 * tied to staff for none (identity's answer, read first: if it fails the run fails and the old
 * table stays). The buyer account id is held in memory only, never stored or logged. Orders are
 * read page by page, each page in its own read-only unit (no transaction, ADR-0025); only the
 * replacement runs in one read-write unit, so a reader sees the old table or the new one. If the
 * counter's ceiling is hit the rebuild is refused and the old table stays. Rule `system`: run by
 * the nightly job only. Safe to run twice.
 */
export class RebuildProductPairs extends UseCase<
  Record<string, never>,
  ProductPairsRebuilt,
  ProductPairsRebuildFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.rebuild-product-pairs',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RebuildProductPairsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<ProductPairsRebuilt, ProductPairsRebuildFailure>> {
    const { market } = context;
    const { unitOfWork } = this.deps;
    const exclusions = toExclusions(await this.deps.staffTies.tiedAccounts(context));
    const until = this.deps.clock.now();
    const since = until.subtract({ hours: BOUGHT_TOGETHER_WINDOW_DAYS * 24 });
    const counter = new ProductPairCounter(this.deps.maxCounterEntries ?? MAX_COUNTER_ENTRIES);
    // Offer to product, filled page by page: each Offer is asked of catalog once per run. An Offer
    // catalog does not know stays out of the map, and its lines are skipped.
    const productOf = new Map<string, string>();
    const asked = new Set<string>();
    let orders = 0;
    let excludedOrders = 0;
    let skippedLargeOrders = 0;
    let after: PaidOrderCursor | null = null;
    for (;;) {
      const read = await unitOfWork.run(
        market,
        async () =>
          ok(
            await this.deps.orders.paidOrders(
              market,
              { since, until },
              after,
              PRODUCT_PAIR_ORDER_PAGE_SIZE,
            ),
          ),
        { readOnly: true },
      );
      if (!read.ok) throw new Error('ordering.rebuild-product-pairs: read failed');
      const unknown: Id<'Offer'>[] = [];
      for (const order of read.value.orders) {
        for (const line of order.lines) {
          if (!asked.has(line.offerId)) {
            asked.add(line.offerId);
            unknown.push(line.offerId as Id<'Offer'>);
          }
        }
      }
      if (unknown.length > 0) {
        // Throws when catalog refuses or fails: the run fails and the old table stays.
        const found = await this.deps.products.productsOf(context, unknown);
        for (const [offerId, productId] of found) productOf.set(offerId, productId);
      }
      for (const order of read.value.orders) {
        orders += 1;
        const products = countedProducts(order, exclusions, productOf);
        if (products === 'excluded') {
          excludedOrders += 1;
          continue;
        }
        const outcome = counter.add(order.accountId, products);
        if (outcome === 'ceiling') return err({ code: 'ordering.product-pairs-too-many' });
        if (outcome === 'skipped-large') skippedLargeOrders += 1;
      }
      if (read.value.next === null) break;
      after = read.value.next;
    }
    const rows = counter.rows();
    return unitOfWork.run<ProductPairsRebuilt, ProductPairsRebuildFailure>(
      market,
      async () =>
        ok({
          rows: await this.deps.pairs.replacePairs(market, rows, until),
          orders,
          excludedOrders,
          skippedLargeOrders,
        }),
      { timeoutMs: MAX_UNIT_TIMEOUT_MS },
    );
  }
}
