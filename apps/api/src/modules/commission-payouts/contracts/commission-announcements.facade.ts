import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type {
  MarketCommissionSetting,
  MarketCommissionValue,
} from '../domain/market-commission-change';

export type {
  MarketCommissionSetting,
  MarketCommissionValue,
} from '../domain/market-commission-change';
import type { SELLER_RATE_SETTING } from '../domain/seller-setting';

/** What a change is told apart by when it is asked whom it reaches. */
export interface AnnouncedChange {
  /**
   * `commission-rate`: one seller's own rate; `category-difference`: the commission in one category;
   * `category-move`: of one seller's products that were moved to another category. Each with a value of the form of the general rate.
   */
  readonly setting:
    MarketCommissionSetting | typeof SELLER_RATE_SETTING | 'category-difference' | 'category-move';
  readonly startsAt: Temporal.Instant;
}

/**
 * One thing sellers have to be told about the Market's commission and payout terms, or one seller about
 * its own payout terms or rate (ADR-0077, commission settings PR 2, 3 and 5).
 */
export interface CommissionAnnouncement extends AnnouncedChange {
  readonly versionId:
    | Id<'MarketCommissionVersion'>
    | Id<'SellerSettingVersion'>
    | Id<'CategoryDifferenceVersion'>
    | Id<'CategoryMove'>;
  /** The one seller it is for; null: every seller the Market's value reaches. */
  readonly sellerId: Id<'Seller'> | null;
  /**
   * `scheduled`: something worse for sellers, until it starts. `cancelled`: it will not happen, for those
   * who were told. `started`: something else came into force.
   */
  readonly moment: 'scheduled' | 'cancelled' | 'started';
  readonly before: MarketCommissionValue;
  readonly after: MarketCommissionValue;
  /** What a planned change of the Market makes of the new value later, for a seller back on it. */
  readonly later: {
    readonly value: MarketCommissionValue;
    readonly startsAt: Temporal.Instant;
  } | null;
  /** The category a `category-difference` is for, with the names from the root to it; else null. */
  readonly category: { readonly id: Id<'Category'>; readonly path: string } | null;
  /** The products a `category-move` is for: how many, and the names of where they were and are; else null. */
  readonly moved: {
    readonly from: string;
    readonly to: string;
    readonly products: number;
  } | null;
  /** Whether the value is a general rate that is another one in some categories. */
  readonly byCategory: { readonly before: boolean; readonly after: boolean };
  /** The Market's currency, of a payout minimum. */
  readonly currency: string;
  /** The Market's zone: a change starts at midnight there. */
  readonly timeZone: string;
}

export type CommissionAnnouncementsFailure = AccessDenied;

/**
 * What `notifications` asks to tell sellers about the commission. Each method runs one use case with the
 * caller's `CallContext` unchanged; rule `system`. Not exposed over HTTP. No admin and no reason.
 */
export interface CommissionAnnouncementsFacade {
  /** Everything to be told now, oldest decision first. */
  dueAnnouncements(
    context: CallContext,
  ): Promise<Result<readonly CommissionAnnouncement[], CommissionAnnouncementsFailure>>;
  /**
   * Those of up to 500 sellers a change of the Market does not reach, because a value of their own holds
   * when it starts.
   */
  untouchedSellers(
    context: CallContext,
    change: AnnouncedChange,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<ReadonlySet<Id<'Seller'>>, CommissionAnnouncementsFailure>>;
}

export const COMMISSION_ANNOUNCEMENTS_FACADE = Symbol('COMMISSION_ANNOUNCEMENTS_FACADE');
