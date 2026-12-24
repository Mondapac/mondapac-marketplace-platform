import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  AdminCreditReportPage,
  AdminCreditReportRow,
  AdminCreditReportWindow,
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

export const ADMIN_CREDIT_REPORT_READER = Symbol('wallet.AdminCreditReportReader');
