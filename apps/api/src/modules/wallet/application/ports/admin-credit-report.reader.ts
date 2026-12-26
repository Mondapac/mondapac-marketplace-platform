import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  AdminCreditReportPage,
  AdminCreditReportRow,
  AdminCreditReportWindow,
  PointsCreditCost,
} from '../../contracts/wallet-reporting.facade';

/**
 * The reads behind reporting's admin credits (Net revenue PR 1.2): only requests whose money was
 * given. Runs in a read-only unit, scoped to the Market.
 */
export interface AdminCreditReportReader {
  creditsOf(
    market: MarketContext,
    creditIds: readonly Id<'WalletCreditRequest'>[],
  ): Promise<readonly AdminCreditReportRow[]>;
  creditsGiven(
    market: MarketContext,
    window: AdminCreditReportWindow,
    after: Id<'WalletCreditRequest'> | null,
    limit: number,
  ): Promise<AdminCreditReportPage>;
}

/** The credits buyers took with points, summed in the database (marketing plan PR 6.3). */
export interface PointsCreditReader {
  given(
    market: MarketContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    currency: string,
  ): Promise<PointsCreditCost>;
}

export const POINTS_CREDIT_READER = Symbol('wallet.PointsCreditReader');
export const ADMIN_CREDIT_REPORT_READER = Symbol('wallet.AdminCreditReportReader');
