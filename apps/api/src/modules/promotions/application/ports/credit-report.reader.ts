import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  CreditReportPage,
  CreditReportRow,
  CreditReportWindow,
} from '../../contracts/promotions-reporting.facade';

/**
 * The reads behind reporting's credit facts (Net revenue PR 1.2). Runs in a read-only unit, scoped
 * to the Market. A test-mode note (RECORDED) is never answered.
 */
export interface CreditReportReader {
  cashbackOfOrders(
    market: MarketContext,
    orderIds: readonly Id<'Order'>[],
  ): Promise<readonly CreditReportRow[]>;
  referralCreditsOf(
    market: MarketContext,
    creditIds: readonly Id<'PromotionCredit'>[],
  ): Promise<readonly CreditReportRow[]>;
  referralCreditsGiven(
    market: MarketContext,
    window: CreditReportWindow,
    after: Id<'PromotionCredit'> | null,
    limit: number,
  ): Promise<CreditReportPage>;
}

export const CREDIT_REPORT_READER = Symbol('promotions.CreditReportReader');
