import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  AdminCreditReportWindow,
  GivenCreditPage,
  GivenCreditRow,
  PointsCreditCost,
} from '../../contracts/wallet-reporting.facade';

/**
 * The reads behind the credits reporting records (Net revenue PR 1.2): only credits whose money was
 * given. Runs in a read-only unit, scoped to the Market.
 */
export interface GivenCreditReader<K extends string> {
  creditsOf(
    market: MarketContext,
    creditIds: readonly Id<K>[],
  ): Promise<readonly GivenCreditRow<K>[]>;
  creditsGiven(
    market: MarketContext,
    window: AdminCreditReportWindow,
    after: Id<K> | null,
    limit: number,
  ): Promise<GivenCreditPage<K>>;
}
/** The credits admins gave, by request. */
export type AdminCreditReportReader = GivenCreditReader<'WalletCreditRequest'>;

/** The credits buyers took with points, by the grant's journal. */
export interface PointsCreditReader extends GivenCreditReader<'WalletJournal'> {
  /** Their sum, in the database (marketing plan PR 6.3). */
  given(
    market: MarketContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    currency: string,
  ): Promise<PointsCreditCost>;
}

export const POINTS_CREDIT_READER = Symbol('wallet.PointsCreditReader');
export const ADMIN_CREDIT_REPORT_READER = Symbol('wallet.AdminCreditReportReader');
