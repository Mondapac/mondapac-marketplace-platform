import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/**
 * The reason of a grant that a buyer took with points: {@link WalletReportingFacade.pointsCreditCost}
 * sums it. Reserved for `loyalty`: a grant of anything else with it would be counted as a points reward.
 */
export const POINTS_CREDIT_REASON = 'points-reward';

/** The longest window one {@link WalletReportingFacade.pointsCreditCost} covers. */
export const MAX_POINTS_CREDIT_WINDOW_DAYS = 400;

/** The store credits given for points in a window (marketing plan PR 6.3). */
export interface PointsCreditCost {
  readonly count: number;
  /** Minor units as given: what is spent, or ends unused, later stays in it. */
  readonly amount: bigint;
}

/** The most ids one read of admin credits answers; more is refused. */
export const MAX_ADMIN_CREDIT_REPORT_IDS = 100;
/** The most rows one page of admin credits holds. */
export const MAX_ADMIN_CREDIT_REPORT_PAGE = 500;

export type AdminCreditReportFailure = AccessDenied | { readonly code: 'validation.failed' };

/**
 * One admin credit that was given, as reporting records it (Net revenue PR 1.2). Id and money only:
 * no customer, admin, note, reason or journal. The cost is always the platform's, belongs to no
 * order, and never changes once given.
 */
export interface AdminCreditReportRow {
  readonly creditId: Id<'WalletCreditRequest'>;
  /** Minor units, above 0. */
  readonly amount: bigint;
  readonly currency: string;
  /** When the wallet was credited: at the request when granted at once, else at the approval. */
  readonly givenAt: Temporal.Instant;
}

/** A half-open window `[from, to)` of `givenAt`; `from` null means from the first credit. */
export interface AdminCreditReportWindow {
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant;
}

export interface AdminCreditReportPage {
  readonly credits: readonly AdminCreditReportRow[];
  /** The credit id to pass as `after` for the next page; null on the last page. */
  readonly next: string | null;
}

/**
 * What `reporting` may read of the wallet (Net revenue PR 1.2): the credits admins gave, and nothing
 * else but {@link pointsCreditCost}. A promotion's cashback or referral reward also reaches the wallet as
 * a grant, and is read from promotions only, so it is never counted twice. Every other method is rule
 * `system`: only reporting's worker calls it, as the Market's system actor. The Market's wallet switch does not
 * matter: money already given stays given.
 */
export interface WalletReportingFacade {
  /**
   * The admin credits of the ids (1 to {@link MAX_ADMIN_CREDIT_REPORT_IDS}), by id. One that is
   * unknown, of another Market, or not given (pending, rejected, expired) is absent.
   */
  adminCredits(
    context: CallContext,
    request: { readonly creditIds: readonly Id<'WalletCreditRequest'>[] },
  ): Promise<Result<readonly AdminCreditReportRow[], AdminCreditReportFailure>>;

  /**
   * The admin credits given in the window, by id after `after`, at most `limit` (1 to
   * {@link MAX_ADMIN_CREDIT_REPORT_PAGE}).
   */
  adminCreditsGiven(
    context: CallContext,
    request: {
      readonly window: AdminCreditReportWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ): Promise<Result<AdminCreditReportPage, AdminCreditReportFailure>>;

  /**
   * The store credits of the row Mondapoint rewards of the Marketing cost card. Asked by the admin who
   * opens the page, with the keys of that card (`commission-payouts.settlement.view` and
   * `promotions.promotion.manage`); totals only, no customer.
   */
  pointsCreditCost(
    context: CallContext,
    request: {
      /** Given in `[from, to)`, at most {@link MAX_POINTS_CREDIT_WINDOW_DAYS} days. */
      readonly window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant };
      readonly currency: string;
    },
  ): Promise<Result<PointsCreditCost, AdminCreditReportFailure>>;
}

/** Nest token of the {@link WalletReportingFacade}, provided and exported by `WalletModule`. */
export const WALLET_REPORTING_FACADE = Symbol('WALLET_REPORTING_FACADE');
