import type { CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import {
  countAdminWorkQueue,
  type WorkQueueCountDependencies,
} from '../../../../platform/work-queue/count-work-queue';
import {
  PAID_WITHIN_DAYS,
  type MoneyToSellers,
  type MoneyToSellersQuery,
} from '../../contracts/commission-payouts-work-queue.facade';
import { COMMISSION_PAYOUTS_PAYOUT_VIEW } from '../../contracts/permissions';
import type { MoneyToSellersReader } from '../ports/money-to-sellers.reader';

export interface ViewMoneyToSellersDependencies extends WorkQueueCountDependencies<MoneyToSellersReader> {
  /** The Market's own currency and IANA zone (Market configuration). */
  readonly marketOf: (market: MarketContext) => {
    readonly defaultCurrency: string;
    readonly timezone: string;
  };
}

/**
 * `commission-payouts.view-money-to-sellers` (dashboard plan PR 3): what is on its way to the
 * sellers' banks, the next payout run and what was paid in the last {@link PAID_WITHIN_DAYS} days,
 * for the admin dashboard. Totals only: no seller, payout or order. The key of the Payouts page its
 * rows open, `commission-payouts.payout.view`, platform admins acting as themselves only.
 */
export class ViewMoneyToSellers extends UseCase<MoneyToSellersQuery, MoneyToSellers, AccessDenied> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-money-to-sellers',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_PAYOUT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ViewMoneyToSellersDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    query: MoneyToSellersQuery,
  ): Promise<Result<MoneyToSellers, AccessDenied>> {
    const { market } = context;
    return countAdminWorkQueue(this.deps, context, query, async (reader) => {
      const { defaultCurrency: currency, timezone } = this.deps.marketOf(market);
      const paidSince = query.now.subtract({ hours: PAID_WITHIN_DAYS * 24 });
      const [onItsWay, paid, slotAt] = await Promise.all([
        reader.onItsWay(market, currency),
        reader.paidSince(market, currency, paidSince),
        reader.nextSlot(market, query.now),
      ]);
      if (slotAt === null) return { currency, onItsWay, paid, paidSince, nextRun: null };
      const day = slotAt.toZonedDateTimeISO(timezone).toPlainDate();
      const dayEnd = day.add({ days: 1 }).toZonedDateTime(timezone).toInstant();
      const shops = await reader.sellersWithSlot(market, slotAt, dayEnd);
      return { currency, onItsWay, paid, paidSince, nextRun: { at: slotAt, day, shops } };
    });
  }
}
