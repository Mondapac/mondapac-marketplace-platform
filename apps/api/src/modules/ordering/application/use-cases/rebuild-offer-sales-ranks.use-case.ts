import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MAX_UNIT_TIMEOUT_MS,
  type UnitOfWork,
} from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_SALES_RANK_ENTRIES,
  SALES_RANK_WINDOW_HOURS,
  SalesRankCounter,
  type SalesExclusions,
} from '../../domain/offer-sales-ranks';
import { SellerPopularityCounter } from '../../domain/seller-popularity';
import type {
  OfferSalesRankStore,
  PaidOrderCursor,
  StaffTiesReader,
} from '../ports/offer-sales-ranks.store';

export interface RebuildOfferSalesRanksDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly ranks: OfferSalesRankStore;
  readonly staffTies: StaffTiesReader;
  readonly clock: Clock;
  /** The counter's ceiling; {@link MAX_SALES_RANK_ENTRIES} unless a test lowers it. */
  readonly maxEntries?: number;
}

/** Paid orders read per page while counting. */
export const PAID_ORDER_PAGE_SIZE = 1000;

export interface OfferSalesRanksRebuilt {
  /** Rows stored, over all periods. */
  readonly rows: number;
  /** Stores given a popularity tier. */
  readonly sellers: number;
  /** Paid orders read in the 30-day window. */
  readonly orders: number;
  /** Orders that added nothing because their buyer is tied to staff or to every line's seller. */
  readonly excludedOrders: number;
}

export type OfferSalesRanksRebuildFailure = { readonly code: 'ordering.sales-ranks-too-many' };

/**
 * `ordering.rebuild-offer-sales-ranks` (showcases phase 1): for one Market, ranks the Offers by the
 * distinct buyer accounts of their paid orders in the last 24 hours, 7 days and 30 days (by
 * confirmation time, ending at the Clock's now; lines of cancelled seller orders do not count) and
 * replaces the Market's ranking with them. The same pass counts each store's popularity tier
 * (storefront sellers page, phase 3), replaced in the same unit. A buyer tied to a seller's team is not counted for that
 * seller's Offers, a buyer tied to staff for none (identity's answer, read first: if it fails the
 * run fails and the old ranking stays). The buyer account id is held in memory only, never stored
 * or logged. Orders are read page by page, each page in its own read-only unit (no transaction,
 * ADR-0025); only the replacement (delete and insert) runs in one read-write unit, so a reader sees
 * the old ranking or the new one. If the counter's ceiling is hit the rebuild is refused and the
 * old ranking stays. Rule `system`: run by the 15-minute job only. Safe to run twice.
 */
export class RebuildOfferSalesRanks extends UseCase<
  Record<string, never>,
  OfferSalesRanksRebuilt,
  OfferSalesRanksRebuildFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.rebuild-offer-sales-ranks',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RebuildOfferSalesRanksDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<OfferSalesRanksRebuilt, OfferSalesRanksRebuildFailure>> {
    const { market } = context;
    const { unitOfWork, ranks } = this.deps;
    const exclusions = toExclusions(await this.deps.staffTies.tiedAccounts(context));
    const until = this.deps.clock.now();
    const since = until.subtract({ hours: SALES_RANK_WINDOW_HOURS });
    const counter = new SalesRankCounter(
      until.epochMilliseconds,
      exclusions,
      this.deps.maxEntries ?? MAX_SALES_RANK_ENTRIES,
    );
    const popularity = new SellerPopularityCounter(exclusions);
    let orders = 0;
    let excludedOrders = 0;
    let after: PaidOrderCursor | null = null;
    for (;;) {
      const read = await unitOfWork.run(
        market,
        async () =>
          ok(await ranks.paidOrders(market, { since, until }, after, PAID_ORDER_PAGE_SIZE)),
        { readOnly: true },
      );
      if (!read.ok) throw new Error('ordering.rebuild-offer-sales-ranks: read failed');
      for (const order of read.value.orders) {
        orders += 1;
        const outcome = counter.add(order);
        if (outcome === 'ceiling') return err({ code: 'ordering.sales-ranks-too-many' });
        if (outcome === 'excluded') excludedOrders += 1;
        else popularity.add(order);
      }
      if (read.value.next === null) break;
      after = read.value.next;
    }
    const rows = counter.ranks();
    const tiers = popularity.tiers();
    return unitOfWork.run<OfferSalesRanksRebuilt, OfferSalesRanksRebuildFailure>(
      market,
      async () =>
        ok({
          rows: await ranks.replaceRanks(market, rows, until),
          sellers: await ranks.replaceSellerTiers(market, tiers, until),
          orders,
          excludedOrders,
        }),
      { timeoutMs: MAX_UNIT_TIMEOUT_MS },
    );
  }
}

/** Identity's ties as the counter's exclusions. */
export function toExclusions(
  ties: readonly { readonly accountId: string; readonly sellerId: string | null }[],
): SalesExclusions {
  const staffAccounts = new Set<string>();
  const sellerTies = new Map<string, Set<string>>();
  for (const tie of ties) {
    if (tie.sellerId === null) {
      staffAccounts.add(tie.accountId);
      continue;
    }
    const sellers = sellerTies.get(tie.accountId);
    if (sellers === undefined) sellerTies.set(tie.accountId, new Set([tie.sellerId]));
    else sellers.add(tie.sellerId);
  }
  return { staffAccounts, sellerTies };
}
